import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { formatBeijingTime, getAccessToken, getDeviceOrder, getRefreshIntervalMs, getUserProfile, setDeviceOrder, setRefreshIntervalMs, sortDevicesByOrder } from './config';
import { checkHealth, fetchAlarms, fetchDevices, fetchHistory, fetchLatest, setNetworkListener, setUnauthorizedHandler } from './services/httpClient';
import { BrandMark, Chip, NAV_TABS, NavIcon } from './components/Icons';
import { SmartModal } from './components/SmartModal';
import { LoginView } from './views/LoginView';
import { DashboardView } from './views/DashboardView';
import { ControlView } from './views/ControlView';
import { ThresholdsAlarmsView } from './views/ThresholdsAlarmsView';
import { HistoryLogsView } from './views/HistoryLogsView';
import { AccountView } from './views/AccountView';
import { SensorNodeView } from './views/SensorNodeView';
import type { Alarm, Device, DeviceTelemetrySnapshot, ModalSpec, TabKey, User } from './types';

export default function App() {
  const [sensorNodeMode, setSensorNodeMode] = useState(false);
  const [authenticated, setAuthenticated] = useState(() => getAccessToken().length > 0);
  const [user, setUser] = useState<User | null>(() => getUserProfile());
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [audit, setAudit] = useState(false);
  const [rulesFirst, setRulesFirst] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState('lab001');
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceOrder, setDeviceOrderState] = useState<string[]>(() => getDeviceOrder());
  const [telemetry, setTelemetry] = useState<Record<string, DeviceTelemetrySnapshot>>({});
  const [refreshIntervalMs, setRefreshIntervalState] = useState(() => getRefreshIntervalMs());
  const [isLandscape, setIsLandscape] = useState(
    () => window.innerWidth >= 760 && window.innerWidth > window.innerHeight,
  );

  const [openAlarms, setOpenAlarms] = useState<Alarm[]>([]);
  const [alarmReady, setAlarmReady] = useState(false);
  const alarmsCacheRef = useRef<Record<string, Alarm[]>>({});
  const rawDevicesRef = useRef<Device[]>([]);

  const [networkOffline, setNetworkOffline] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [probing, setProbing] = useState(false);

  const [activeModal, setActiveModal] = useState<ModalSpec | null>(null);
  const confirmActionRef = useRef<() => void>(() => {});

  const alarmSeqRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const delayMsRef = useRef(1000);
  const probingRef = useRef(false);
  const offlineRef = useRef(false);
  const selectedRef = useRef(selectedDevice);
  const explicitDeviceRef = useRef(false);
  const inFlightRef = useRef<Set<string>>(new Set());
  const refreshIntervalRef = useRef(refreshIntervalMs);
  const devicesRef = useRef(devices);
  const deviceOrderRef = useRef(deviceOrder);

  const updateRefreshInterval = useCallback((ms: number) => {
    const value = Math.min(60000, Math.max(1000, Math.round(ms)));
    setRefreshIntervalMs(value);
    refreshIntervalRef.current = value;
    setRefreshIntervalState(value);
  }, []);

  const updateDeviceOrder = useCallback((order: string[]) => {
    setDeviceOrder(order);
    deviceOrderRef.current = order;
    setDeviceOrderState(order);
    if (rawDevicesRef.current.length > 0) {
      setDevices(sortDevicesByOrder(rawDevicesRef.current, order));
    }
  }, []);

  useEffect(() => { selectedRef.current = selectedDevice; }, [selectedDevice]);
  useEffect(() => { devicesRef.current = devices; }, [devices]);
  useEffect(() => { deviceOrderRef.current = deviceOrder; }, [deviceOrder]);

  const pollSelected = useCallback(async (deviceId: string) => {
    if (!authenticated || offlineRef.current || document.hidden || inFlightRef.current.has(deviceId)) return;
    inFlightRef.current.add(deviceId);
    try {
      const devPromise = fetchDevices();
      const device = devicesRef.current.find((d) => d.deviceId === deviceId);
      const colorful = device ? device.boardProfile === 'COLORFUL' : deviceId === 'lab002';
      const sensorKey = device?.boardProfile === 'MOBILE' ? 'vib' : colorful ? 'light' : 'temp';
      const [devRes, latestRes, historyRes, alarmRes] = await Promise.allSettled([
        devPromise, fetchLatest(deviceId), fetchHistory(deviceId, sensorKey, 30), fetchAlarms(deviceId, 'open'),
      ]);
      if (devRes.status === 'fulfilled') {
        const list = devRes.value.data ?? [];
        rawDevicesRef.current = list;
        const ordered = sortDevicesByOrder(list, deviceOrderRef.current);
        setDevices(ordered);
        if ((!explicitDeviceRef.current || !list.some((d) => d.deviceId === selectedRef.current)) && ordered.length > 0) {
          setSelectedDevice(ordered[0].deviceId);
        }
      }
      setTelemetry((prev) => {
        const old = prev[deviceId] ?? { latest: [], points: [], updatedAt: '--', error: '', chartError: false };
        return { ...prev, [deviceId]: {
          latest: latestRes.status === 'fulfilled' ? latestRes.value.data ?? [] : old.latest,
          points: historyRes.status === 'fulfilled' ? historyRes.value.data ?? [] : old.points,
          updatedAt: latestRes.status === 'fulfilled' ? formatBeijingTime(new Date().toISOString()).slice(-8) : old.updatedAt,
          error: latestRes.status === 'rejected' ? '刷新失败，已显示的数据可能过期' : '',
          chartError: historyRes.status === 'rejected',
        } };
      });
      if (alarmRes.status === 'fulfilled') {
        const alarmList = alarmRes.value.data ?? [];
        alarmsCacheRef.current[deviceId] = alarmList;
        if (deviceId === selectedRef.current) {
          setOpenAlarms(alarmList);
          setAlarmReady(alarmRes.value.data !== null);
        }
      }
    } finally { inFlightRef.current.delete(deviceId); }
  }, [authenticated]);

  useEffect(() => {
    offlineRef.current = networkOffline;
  }, [networkOffline]);

  useEffect(() => {
    const onResize = () => {
      setIsLandscape(window.innerWidth >= 760 && window.innerWidth > window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const refreshAlarms = useCallback(async () => {
    if (offlineRef.current || !authenticated) return;
    const seq = ++alarmSeqRef.current;
    try {
      const res = await fetchAlarms(selectedDevice, 'open');
      if (seq !== alarmSeqRef.current) return;
      setOpenAlarms(res.data ?? []);
      setAlarmReady(res.data !== null);
    } catch {
      if (seq === alarmSeqRef.current) setAlarmReady(false);
    }
  }, [authenticated, selectedDevice]);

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
    setUnauthorizedHandler(() => {
      setActiveModal(null);
      setAuthenticated(false);
      setUser(null);
      setTab('dashboard');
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
  }, []);

  useEffect(() => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    if (networkOffline) {
      delayMsRef.current = 1000;
      scheduleProbe();
    } else if (authenticated) {
      void refreshAlarms();
    }
    return () => {
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    };
  }, [authenticated, networkOffline, refreshAlarms, scheduleProbe]);

  useEffect(() => {
    if (!authenticated) return;
    void pollSelected(selectedDevice);
    const timer = window.setInterval(() => void pollSelected(selectedRef.current), refreshIntervalMs);
    const onVisible = () => { if (!document.hidden) void pollSelected(selectedRef.current); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [authenticated, pollSelected, refreshIntervalMs, selectedDevice]);

  useEffect(() => {
    let handle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener('backButton', () => {
      if (activeModal) {
        setActiveModal(null);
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
  }, [activeModal, authenticated, tab]);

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

  const navigateTab = useCallback((key: string) => {
    const isAudit = key === 'audit';
    const isRules = key === 'rules';
    setAudit(isAudit);
    setRulesFirst(isRules);
    setTab(isAudit ? 'history' : isRules ? 'alarms' : (key as TabKey));
  }, []);

  const selectDevice = useCallback((deviceId: string) => {
    explicitDeviceRef.current = true;
    alarmSeqRef.current += 1;
    selectedRef.current = deviceId;
    setSelectedDevice(deviceId);
    const cachedAlarms = alarmsCacheRef.current[deviceId];
    if (cachedAlarms) {
      setOpenAlarms(cachedAlarms);
      setAlarmReady(true);
    } else {
      setOpenAlarms([]);
      setAlarmReady(false);
    }
    void pollSelected(deviceId);
  }, [pollSelected]);

  const alarmBadgeText = openAlarms.length > 99 ? '99+' : String(openAlarms.length);

  return (
    <div className="app-root">
      {sensorNodeMode ? (
        <SensorNodeView onExit={() => setSensorNodeMode(false)} />
      ) : !authenticated ? (
        <LoginView
          onEnterSensorNode={() => setSensorNodeMode(true)}
          onAuthenticated={(u) => {
            setUser(u);
            setTab('dashboard');
            setSelectedDevice('lab001');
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
                  <div className="brand-sub">智慧实验室</div>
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
                      {item.key === 'alarms' && openAlarms.length > 0 && (
                        <span className="alarm-badge">{alarmBadgeText}</span>
                      )}
                    </button>
                  );
                })}
              </div>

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
                <span className="top-bar-title">Smart Lab</span>
                <Chip tone="primary">{selectedDevice}</Chip>
              </header>
            )}

            <main className="main-scroll">
              <div className="main-inner" key={tab}>
                {tab === 'dashboard' && (
                  <DashboardView
                    selectedDevice={selectedDevice}
                    devices={devices}
                    snapshot={telemetry[selectedDevice]}
                    refreshIntervalMs={refreshIntervalMs}
                    onSetRefreshInterval={updateRefreshInterval}
                    onSetDeviceOrder={updateDeviceOrder}
                    alarms={openAlarms}
                    alarmReady={alarmReady}
                    networkOffline={networkOffline}
                    onSelect={selectDevice}
                    onRefreshAlarms={() => { void pollSelected(selectedDevice); }}
                    onNavigateTab={navigateTab}
                  />
                )}
                {tab === 'control' && (
                  <ControlView
                    deviceId={selectedDevice}
                    networkOffline={networkOffline}
                    onRequestModal={openModal}
                  />
                )}
                {tab === 'alarms' && (
                  <ThresholdsAlarmsView
                    deviceId={selectedDevice}
                    rulesFirst={rulesFirst}
                    onUpdate={() => void refreshAlarms()}
                  />
                )}
                {tab === 'history' && <HistoryLogsView deviceId={selectedDevice} audit={audit} />}
                {tab === 'account' && (
                  <AccountView
                    deviceId={selectedDevice}
                    devices={devices}
                    onEnterSensorNode={() => setSensorNodeMode(true)}
                    refreshIntervalMs={refreshIntervalMs}
                    onSetRefreshInterval={updateRefreshInterval}
                    onSetDeviceOrder={updateDeviceOrder}
                    onOpenModal={openModal}
                    onSignedOut={() => {
                      setAuthenticated(false);
                      setUser(null);
                      setTab('dashboard');
                    }}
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
                        {item.key === 'alarms' && openAlarms.length > 0 && (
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
