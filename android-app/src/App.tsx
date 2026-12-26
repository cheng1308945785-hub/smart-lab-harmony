import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import {
  formatBeijingTime,
  getAccessToken,
  getInstrumentOrder,
  getRefreshIntervalMs,
  getUserProfile,
  setInstrumentOrder,
  setRefreshIntervalMs,
  sortInstrumentsByOrder,
} from './config';
import {
  checkHealth,
  deleteInstrument,
  fetchHistory,
  fetchInstrumentDetail,
  fetchInstruments,
  setNetworkListener,
  setUnauthorizedHandler,
} from './services/httpClient';
import { BrandMark, NAV_TABS, NavIcon, UiIcon } from './components/Icons';
import { ToastBanner } from './components/HelpTip';
import { SmartModal } from './components/SmartModal';
import { LoginView } from './views/LoginView';
import { DashboardView } from './views/DashboardView';
import { ControlView } from './views/ControlView';
import { ThresholdsAlarmsView } from './views/ThresholdsAlarmsView';
import { HistoryLogsView } from './views/HistoryLogsView';
import { AccountView } from './views/AccountView';
import { SensorNodeView } from './views/SensorNodeView';
import type {
  InstrumentSnapshot,
  InstrumentSummary,
  ModalSpec,
  TabKey,
  ToastTone,
  User,
} from './types';

export default function App() {
  const [sensorNodeMode, setSensorNodeMode] = useState(false);
  const [authenticated, setAuthenticated] = useState(() => getAccessToken().length > 0);
  const [user, setUser] = useState<User | null>(() => getUserProfile());
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [audit, setAudit] = useState(false);
  const [rulesFirst, setRulesFirst] = useState(false);
  const [historySensor, setHistorySensor] = useState<string>('temp');
  const [toast, setToast] = useState<{ text: string; tone: ToastTone } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [instruments, setInstruments] = useState<InstrumentSummary[]>([]);
  const [instrumentsLoaded, setInstrumentsLoaded] = useState(false);
  const [selectedInstrumentId, setSelectedInstrumentId] = useState<number | null>(null);
  const [instrumentOrder, setInstrumentOrderState] = useState<number[]>(() => getInstrumentOrder());
  const [snapshots, setSnapshots] = useState<Record<number, InstrumentSnapshot>>({});
  const [refreshIntervalMs, setRefreshIntervalState] = useState(() => getRefreshIntervalMs());
  const [isLandscape, setIsLandscape] = useState(
    () => window.innerWidth >= 760 && window.innerWidth > window.innerHeight,
  );

  const [networkOffline, setNetworkOffline] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [probing, setProbing] = useState(false);

  const [activeModal, setActiveModal] = useState<ModalSpec | null>(null);
  const confirmActionRef = useRef<() => void>(() => {});

  const retryTimerRef = useRef<number | null>(null);
  const delayMsRef = useRef(1000);
  const probingRef = useRef(false);
  const offlineRef = useRef(false);
  const selectedIdRef = useRef<number | null>(null);
  const explicitSelectRef = useRef(false);
  const rawInstrumentsRef = useRef<InstrumentSummary[]>([]);
  const instrumentOrderRef = useRef<number[]>(instrumentOrder);
  const inFlightListRef = useRef(false);
  const inFlightDetailRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    selectedIdRef.current = selectedInstrumentId;
  }, [selectedInstrumentId]);

  useEffect(() => {
    instrumentOrderRef.current = instrumentOrder;
  }, [instrumentOrder]);

  useEffect(() => {
    offlineRef.current = networkOffline;
  }, [networkOffline]);

  const clearSessionState = useCallback(() => {
    setActiveModal(null);
    setAuthenticated(false);
    setUser(null);
    setTab('dashboard');
    setInstruments([]);
    setInstrumentsLoaded(false);
    setSelectedInstrumentId(null);
    setSnapshots({});
    selectedIdRef.current = null;
    explicitSelectRef.current = false;
    rawInstrumentsRef.current = [];
  }, []);

  const updateRefreshInterval = useCallback((ms: number) => {
    const value = Math.min(60000, Math.max(1000, Math.round(ms)));
    setRefreshIntervalMs(value);
    setRefreshIntervalState(value);
  }, []);

  const updateInstrumentOrder = useCallback((order: number[]) => {
    setInstrumentOrder(order);
    instrumentOrderRef.current = order;
    setInstrumentOrderState(order);
    if (rawInstrumentsRef.current.length > 0) {
      setInstruments(sortInstrumentsByOrder(rawInstrumentsRef.current, order));
    }
  }, []);

  const pollDetail = useCallback(
    async (instrumentId: number) => {
      if (!authenticated || offlineRef.current || document.hidden || inFlightDetailRef.current.has(instrumentId)) {
        return;
      }
      inFlightDetailRef.current.add(instrumentId);
      try {
        const detailRes = await fetchInstrumentDetail(instrumentId);
        const detail = detailRes.data;
        if (!detail) return;

        const envNode = detail.nodes.find((n) => n.nodeKind === 'hi3861');
        const phoneNode = detail.nodes.find((n) => n.nodeKind === 'phone');
        const trendNode = envNode ?? phoneNode ?? detail.nodes[0];
        const trendSensorKey =
          trendNode?.nodeKind === 'phone' || trendNode?.boardProfile === 'MOBILE'
            ? 'vib'
            : trendNode?.boardProfile === 'COLORFUL'
              ? 'light'
              : 'temp';

        let pointsRes = null;
        let chartError = false;
        if (trendNode) {
          try {
            pointsRes = await fetchHistory(trendNode.deviceId, trendSensorKey, 30);
          } catch {
            chartError = true;
          }
        }

        const updatedAt = formatBeijingTime(new Date().toISOString()).slice(-8);
        setSnapshots((prev) => {
          const old = prev[instrumentId];
          return {
            ...prev,
            [instrumentId]: {
              detail,
              points: pointsRes?.data ?? (chartError ? old?.points ?? [] : []),
              trendSensorKey,
              trendDeviceId: trendNode?.deviceId ?? '',
              updatedAt,
              error: '',
              chartError,
            },
          };
        });
      } catch {
        setSnapshots((prev) => {
          const old = prev[instrumentId] ?? {
            detail: null,
            points: [],
            trendSensorKey: 'temp',
            trendDeviceId: '',
            updatedAt: '--',
            error: '',
            chartError: false,
          };
          return {
            ...prev,
            [instrumentId]: {
              ...old,
              error: '刷新失败，当前保留缓存快照',
            },
          };
        });
      } finally {
        inFlightDetailRef.current.delete(instrumentId);
      }
    },
    [authenticated],
  );

  const pollAll = useCallback(
    async (targetId?: number | null) => {
      if (!authenticated || offlineRef.current || document.hidden || inFlightListRef.current) return;
      inFlightListRef.current = true;
      let activeId = targetId ?? selectedIdRef.current;
      try {
        const listRes = await fetchInstruments();
        const list = listRes.data ?? [];
        rawInstrumentsRef.current = list;
        const ordered = sortInstrumentsByOrder(list, instrumentOrderRef.current);
        setInstruments(ordered);
        setInstrumentsLoaded(true);

        if (ordered.length === 0) {
          activeId = null;
          selectedIdRef.current = null;
          setSelectedInstrumentId(null);
        } else if (
          !explicitSelectRef.current ||
          activeId === null ||
          !ordered.some((item) => item.instrumentId === activeId)
        ) {
          activeId = ordered[0].instrumentId;
          selectedIdRef.current = activeId;
          setSelectedInstrumentId(activeId);
        }
      } catch {
        // retain previous list
      } finally {
        inFlightListRef.current = false;
      }
      if (activeId !== null) {
        await pollDetail(activeId);
      }
    },
    [authenticated, pollDetail],
  );

  const scheduleProbe = useCallback(() => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    if (!offlineRef.current) return;
    retryTimerRef.current = window.setTimeout(() => {
      if (!document.hidden) {
        void retryNow();
      } else {
        scheduleProbe();
      }
    }, delayMsRef.current);
  }, []);

  const retryNow = useCallback(async () => {
    if (probingRef.current || !offlineRef.current) return;
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    probingRef.current = true;
    setProbing(true);
    try {
      await checkHealth();
      delayMsRef.current = 1000;
    } catch {
      delayMsRef.current = Math.min(delayMsRef.current * 2, 30000);
    } finally {
      probingRef.current = false;
      setProbing(false);
      if (offlineRef.current) scheduleProbe();
    }
  }, [scheduleProbe]);

  useEffect(() => {
    const onResize = () => {
      setIsLandscape(window.innerWidth >= 760 && window.innerWidth > window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSessionState();
    });
    setNetworkListener((offline) => {
      if (offline) {
        setNetworkOffline(true);
        setRetryCount((c) => c + 1);
      } else {
        setNetworkOffline(false);
        setRetryCount(0);
        delayMsRef.current = 1000;
      }
    });
    return () => {
      setUnauthorizedHandler(undefined);
      setNetworkListener(undefined);
    };
  }, [clearSessionState]);

  useEffect(() => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    if (networkOffline) {
      delayMsRef.current = 1000;
      scheduleProbe();
    } else if (authenticated && !sensorNodeMode) {
      void pollAll();
    }
    return () => {
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    };
  }, [authenticated, networkOffline, pollAll, scheduleProbe, sensorNodeMode]);

  useEffect(() => {
    if (!authenticated || sensorNodeMode) return;
    void pollAll();
    const timer = window.setInterval(() => void pollAll(), refreshIntervalMs);
    const onVisible = () => {
      if (!document.hidden) void pollAll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authenticated, pollAll, refreshIntervalMs, sensorNodeMode]);

  useEffect(() => {
    let handle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener('backButton', () => {
      if (activeModal) {
        setActiveModal(null);
        return;
      }
      if (sensorNodeMode) {
        setSensorNodeMode(false);
        return;
      }
      if (authenticated && tab !== 'dashboard') {
        setTab('dashboard');
        return;
      }
      void CapApp.exitApp();
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, [activeModal, authenticated, sensorNodeMode, tab]);

  const openModal = useCallback((spec: ModalSpec, confirm: () => void) => {
    setActiveModal((prev) => {
      if (prev !== null) return prev;
      confirmActionRef.current = confirm;
      return spec;
    });
  }, []);

  const closeModal = useCallback((confirmed: boolean) => {
    const action = confirmActionRef.current;
    confirmActionRef.current = () => {};
    setActiveModal(null);
    if (confirmed) action();
  }, []);

  const showToast = useCallback((text: string, tone: ToastTone = 'primary') => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const openSensorHistory = useCallback((sensorKey: string) => {
    setHistorySensor(sensorKey);
    setAudit(false);
    setTab('history');
  }, []);

  const navigateTab = useCallback((key: string) => {
    const isAudit = key === 'audit';
    const isRules = key === 'rules';
    setAudit(isAudit);
    setRulesFirst(isRules);
    setTab(isAudit ? 'history' : isRules ? 'alarms' : (key as TabKey));
  }, []);

  const selectInstrument = useCallback(
    (instrumentId: number) => {
      explicitSelectRef.current = true;
      selectedIdRef.current = instrumentId;
      setSelectedInstrumentId(instrumentId);
      void pollDetail(instrumentId);
    },
    [pollDetail],
  );

  const handleInstrumentCreated = useCallback(
    (created: InstrumentSummary) => {
      explicitSelectRef.current = true;
      selectedIdRef.current = created.instrumentId;
      setSelectedInstrumentId(created.instrumentId);
      setInstruments((prev) => sortInstrumentsByOrder([...prev, created], instrumentOrderRef.current));
      setInstrumentsLoaded(true);
      void pollAll(created.instrumentId);
    },
    [pollAll],
  );

  const handleDeleteInstrument = useCallback(
    async (instrumentId: number) => {
      await deleteInstrument(instrumentId);
      setSnapshots((prev) => {
        const next = { ...prev };
        delete next[instrumentId];
        return next;
      });
      if (selectedIdRef.current === instrumentId) {
        explicitSelectRef.current = false;
        selectedIdRef.current = null;
        setSelectedInstrumentId(null);
      }
      await pollAll();
    },
    [pollAll],
  );

  const currentInstrument = instruments.find((i) => i.instrumentId === selectedInstrumentId);
  const currentSnapshot = selectedInstrumentId !== null ? snapshots[selectedInstrumentId] : undefined;
  const openAlarmCount = currentSnapshot?.detail
    ? currentSnapshot.detail.openAlarms.filter((a) => a.state === 'open').length
    : (currentInstrument?.openAlarmCount ?? 0);
  const alarmBadgeText = openAlarmCount > 99 ? '99+' : String(openAlarmCount);

  return (
    <div className="app-root">
      {sensorNodeMode ? (
        <SensorNodeView onExit={() => setSensorNodeMode(false)} />
      ) : !authenticated ? (
        <LoginView
          onEnterSensorNode={() => setSensorNodeMode(true)}
          onAuthenticated={(u) => {
            setUser(u);
            setInstruments([]);
            setInstrumentsLoaded(false);
            setSelectedInstrumentId(null);
            setSnapshots({});
            selectedIdRef.current = null;
            explicitSelectRef.current = false;
            setTab('dashboard');
            setAuthenticated(true);
          }}
        />
      ) : (
        <div className={`shell ${isLandscape ? 'shell-landscape' : 'shell-portrait'}`}>
          {isLandscape && (
            <aside className="sidebar">
              <div className="sidebar-brand">
                <BrandMark />
                <div>
                  <div className="brand-title">Smart Lab</div>
                  <div className="brand-sub">高值仪器状态监测</div>
                </div>
              </div>

              <div className="sidebar-nav">
                {NAV_TABS.map((item) => {
                  const active = tab === item.key;
                  return (
                    <button
                      type="button"
                      key={item.key}
                      className={`sidebar-item ${active ? 'active' : ''}`}
                      onClick={() => navigateTab(item.key)}
                    >
                      <span className="icon-box">
                        <NavIcon tab={item.key} active={active} />
                      </span>
                      <span className="sidebar-label">{item.title}</span>
                      {item.key === 'alarms' && openAlarmCount > 0 && (
                        <span className="alarm-badge">{alarmBadgeText}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              <button type="button" className="sidebar-sensor-btn" onClick={() => setSensorNodeMode(true)}>
                <UiIcon name="waveform" size={16} />
                <span>切换传感节点模式</span>
              </button>

              <button type="button" className="sidebar-user" onClick={() => navigateTab('account')}>
                <div className="sidebar-user-info">
                  <div className="sidebar-user-name">{user?.displayName ?? '实验室成员'}</div>
                  <div className="sidebar-user-id">{user?.username ?? '--'}</div>
                </div>
                <span className="sidebar-chevron">›</span>
              </button>
            </aside>
          )}

          <div className="main-column">
            {!isLandscape && (
              <header className="top-bar">
                <BrandMark />
                <div className="top-bar-brand">
                  <span className="top-bar-title">Smart Lab</span>
                  <span className="top-bar-sub">{currentInstrument?.name ?? '未创建机床'}</span>
                </div>
                <button
                  type="button"
                  className="top-sensor-pill"
                  onClick={() => setSensorNodeMode(true)}
                >
                  <UiIcon name="waveform" size={14} />
                  <span>传感模式</span>
                </button>
              </header>
            )}

            <main className="main-scroll">
              <div className="main-inner" key={tab}>
                {tab === 'dashboard' && (
                  <DashboardView
                    instruments={instruments}
                    instrumentsLoaded={instrumentsLoaded}
                    selectedInstrumentId={selectedInstrumentId}
                    snapshot={currentSnapshot}
                    refreshIntervalMs={refreshIntervalMs}
                    networkOffline={networkOffline}
                    onSelectInstrument={selectInstrument}
                    onSetRefreshInterval={updateRefreshInterval}
                    onSetInstrumentOrder={updateInstrumentOrder}
                    onRefresh={() => void pollAll()}
                    onNavigateTab={navigateTab}
                    onOpenSensorHistory={openSensorHistory}
                    onOpenModal={openModal}
                    onToast={showToast}
                    onInstrumentCreated={handleInstrumentCreated}
                  />
                )}
                {tab === 'control' && (
                  <ControlView
                    instrument={currentInstrument}
                    detail={currentSnapshot?.detail}
                    networkOffline={networkOffline}
                    onRequestModal={openModal}
                    onRefreshInstrument={() => void pollAll()}
                  />
                )}
                {tab === 'alarms' && (
                  <ThresholdsAlarmsView
                    instrument={currentInstrument}
                    detail={currentSnapshot?.detail}
                    rulesFirst={rulesFirst}
                    onUpdate={() => void pollAll()}
                    onOpenModal={openModal}
                  />
                )}
                {tab === 'history' && (
                  <HistoryLogsView
                    instrument={currentInstrument}
                    detail={currentSnapshot?.detail}
                    audit={audit}
                    initialSensor={historySensor}
                    onOpenModal={openModal}
                  />
                )}
                {tab === 'account' && (
                  <AccountView
                    selectedInstrumentId={selectedInstrumentId}
                    instruments={instruments}
                    onEnterSensorNode={() => setSensorNodeMode(true)}
                    refreshIntervalMs={refreshIntervalMs}
                    onSetRefreshInterval={updateRefreshInterval}
                    onSetInstrumentOrder={updateInstrumentOrder}
                    onDeleteInstrument={handleDeleteInstrument}
                    onOpenModal={openModal}
                    onSignedOut={clearSessionState}
                  />
                )}
              </div>
            </main>

            {!isLandscape && (
              <nav className="bottom-bar" aria-label="主导航">
                {NAV_TABS.map((item) => {
                  const active = tab === item.key;
                  return (
                    <button
                      type="button"
                      key={item.key}
                      className={`bottom-tab ${active ? 'active' : ''}`}
                      onClick={() => navigateTab(item.key)}
                    >
                      <span className="bottom-pill-wrap">
                        <span className={`bottom-pill ${active ? 'active' : ''}`} />
                        <span className="icon-box">
                          <NavIcon tab={item.key} active={active} />
                        </span>
                        {item.key === 'alarms' && openAlarmCount > 0 && (
                          <span className="alarm-badge bottom-badge">{alarmBadgeText}</span>
                        )}
                      </span>
                      <span className="bottom-label">{item.shortTitle}</span>
                    </button>
                  );
                })}
              </nav>
            )}
          </div>
        </div>
      )}

      {networkOffline && (
        <div className="offline-banner" role="status">
          <span className="dot dot-critical" />
          <span className="offline-text">网络连接异常 · 已自动退避重试（第 {retryCount} 次）</span>
          <button
            type="button"
            className="btn-offline-retry"
            disabled={probing}
            onClick={() => void retryNow()}
          >
            {probing ? '重试中…' : '立即重试'}
          </button>
        </div>
      )}

      <ToastBanner toast={toast} />

      {activeModal && (
        <SmartModal
          spec={activeModal}
          onCancel={() => closeModal(false)}
          onConfirm={() => closeModal(true)}
        />
      )}
    </div>
  );
}
