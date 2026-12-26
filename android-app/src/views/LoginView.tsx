import React, { useState } from 'react';
import {
  clearAuth,
  getServerUrl,
  getNodeConfig,
  type NodeConfig,
  LOCAL_SERVER_URL,
  PUBLIC_SERVER_URL,
  setAccessToken,
  setServerUrl,
  setUserProfile,
} from '../config';
import { checkHealth, HttpClientError, login, register } from '../services/httpClient';
import { BrandMark, Chip, UiIcon } from '../components/Icons';
import type { ModalRequest, User } from '../types';

// getNodeConfig supplies demo credentials for missing or blank values.
// Keep an explicit unpaired state across reloads until the next config save.
const NODE_CONFIG_KEY = 'smart_lab_node_config';
const UNPAIRED_CONFIG = JSON.stringify({ deviceId: '', deviceToken: '' });

export function loadSensorConfig(): NodeConfig {
  const config = getNodeConfig();
  try {
    if (localStorage.getItem(NODE_CONFIG_KEY) !== UNPAIRED_CONFIG) return config;
  } catch {
    // Storage unavailable. Stay unpaired.
  }
  return { deviceId: '', deviceToken: '', intervalMs: config.intervalMs };
}

function switchServer(next: string): boolean {
  // Clear device data before publishing the URL, including switches from login/account.
  const queueKey = 'smart_lab_offline_queue';
  try {
    const config = localStorage.getItem(NODE_CONFIG_KEY);
    const queue = localStorage.getItem(queueKey);
    localStorage.setItem(NODE_CONFIG_KEY, UNPAIRED_CONFIG);
    localStorage.removeItem(queueKey);
    if (setServerUrl(next)) return true;
    if (config === null) localStorage.removeItem(NODE_CONFIG_KEY);
    else localStorage.setItem(NODE_CONFIG_KEY, config);
    if (queue !== null) localStorage.setItem(queueKey, queue);
  } catch {
    // Storage unavailable. Keep the existing server.
  }
  return false;
}

export function ServerPanel({
  signedIn = false,
  locked = false,
  onOpenModal,
  onServerSwitched,
}: {
  signedIn?: boolean;
  locked?: boolean;
  onOpenModal?: ModalRequest;
  onServerSwitched?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState(getServerUrl());
  const [serverUrl, setSavedServerUrl] = useState(getServerUrl());
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState(false);
  const [success, setSuccess] = useState(false);
  const [status, setStatus] = useState('');

  const save = (): boolean => {
    const next = url.trim().replace(/\/$/, '');
    setTested(false);
    setSuccess(false);
    if (!/^https?:\/\/[^\s/?#@]+$/i.test(next)) {
      setStatus('请输入完整地址，例如 https://yd.frp-cat.com:51694');
      return false;
    }
    let origin: string;
    try {
      origin = new URL(next).origin;
    } catch {
      setStatus('请输入有效的服务器地址');
      return false;
    }
    const commit = (): boolean => {
      const previous = getServerUrl();
      const ok = next === previous || switchServer(next);
      if (ok && next !== previous) {
        let previousOrigin = '';
        try {
          previousOrigin = new URL(previous).origin;
        } catch {
          // Treat invalid legacy addresses as a change of origin.
        }
        if (signedIn || origin !== previousOrigin) clearAuth();
        onServerSwitched?.();
      }
      setSavedServerUrl(getServerUrl());
      setSuccess(ok);
      setStatus(ok ? '地址已保存' : '地址保存失败');
      return ok;
    };
    if (signedIn && next !== serverUrl && onOpenModal) {
      onOpenModal(
        {
          title: '切换服务器？',
          message: '保存新地址后需重新登录。',
          confirmText: '切换并退出',
          cancelText: '取消',
          tone: 'warn',
        },
        () => { commit(); },
      );
      return false;
    }
    return commit();
  };

  const test = async () => {
    if (url.trim().replace(/\/$/, '') !== serverUrl && !save()) return;
    setTesting(true);
    setStatus('');
    try {
      const result = await checkHealth();
      const ok = result.data?.status === 'up' && result.data?.db === 'up';
      let msg = ok ? `连接正常 · ${result.data?.mode} · 数据库在线` : '服务或数据库异常';
      if (result.data?.mqtt?.running) {
        msg += ` · MQTT :${result.data.mqtt.port} 已就绪`;
      } else if (result.data?.mqtt?.enabled) {
        msg += ' · MQTT 未就绪';
      }
      setSuccess(ok);
      setStatus(msg);
    } catch (err) {
      setSuccess(false);
      const msg = err instanceof HttpClientError ? `[${err.apiError.code}] ${err.apiError.message}` : err instanceof Error ? err.message : '网络异常';
      setStatus(`连接失败 · ${msg}`.slice(0, 72));
    } finally {
      setTested(true);
      setTesting(false);
    }
  };

  return (
    <div className="server-panel">
      <button
        type="button"
        className="server-toggle"
        disabled={locked}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className={`dot ${tested ? (success ? 'dot-safe' : 'dot-critical') : 'dot-quiet'}`} />
        <span className="server-label">服务器连接 · {serverUrl}</span>
        <Chip tone="primary">{expanded ? '收起 ⌃' : '展开 ⌄'}</Chip>
      </button>

      {expanded && (
        <div className="server-body">
          <input
            type="url"
            className="input"
            value={url}
            disabled={testing || locked}
            placeholder={PUBLIC_SERVER_URL}
            onChange={(e) => {
              setUrl(e.target.value);
              setStatus('');
            }}
          />
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-preset-primary"
              disabled={testing || locked}
              onClick={() => {
                setUrl(PUBLIC_SERVER_URL);
                setStatus('');
              }}
            >
              公网穿透 (HTTPS)
            </button>
            <button
              type="button"
              className="btn btn-preset-muted"
              disabled={testing || locked}
              onClick={() => {
                setUrl(LOCAL_SERVER_URL);
                setStatus('');
              }}
            >
              本机调试 (USB/LAN)
            </button>
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-tint" disabled={testing || locked} onClick={save}>
              保存地址
            </button>
            <button
              type="button"
              className="btn btn-tint flex-13"
              disabled={testing || locked}
              onClick={() => void test()}
            >
              {testing ? '检测中…' : '测试 /health'}
            </button>
          </div>
          {status && <Chip tone={success ? 'safe' : 'critical'}>{status}</Chip>}
        </div>
      )}
    </div>
  );
}

export function LoginView({ onAuthenticated, onEnterSensorNode }: { onAuthenticated: (user: User) => void; onEnterSensorNode: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [registerMode, setRegisterMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !username.trim() || !password) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (registerMode) {
        const res = await register({
          username: username.trim(),
          password,
          displayName: displayName.trim() || username.trim(),
        });
        if (!res.data) throw new Error('注册失败');
        setRegisterMode(false);
        setPassword('');
        setMessage('账号已创建，请登录');
      } else {
        const res = await login({ username: username.trim(), password });
        if (!res.data) throw new Error('登录失败');
        setAccessToken(res.data.accessToken);
        setUserProfile(res.data.user);
        onAuthenticated(res.data.user);
      }
    } catch (err) {
      setError(err instanceof HttpClientError ? err.apiError.message : '请求失败，请检查网络与服务器地址');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-hero">
          <BrandMark />
          <h1 className="login-brand-title">Smart Lab</h1>
          <p className="login-brand-sub">高值实验仪器运行状态监测与告警</p>
          <div className="hero-chips">
            <Chip tone="surface">01 感知层 · Hi3861 环境盒 + 手机 MEMS 声振</Chip>
            <Chip tone="surface">02 传输层 · MQTT 主题 ACL + 6 位码秒配</Chip>
            <Chip tone="surface">03 服务层 · 多租户隔离 + MySQL 冷热分层</Chip>
            <Chip tone="surface">04 应用层 · 鸿蒙平板 + 安卓跨生态协同</Chip>
          </div>
          <Chip tone="primary">Smart Lab v2.0 · 高值仪器监测平台</Chip>
        </div>

        <form className="card login-card" onSubmit={(e) => void submit(e)}>
          <div className="login-mobile-brand">
            <BrandMark />
            <span className="brand-text">Smart Lab</span>
          </div>
          <h2 className="page-title">{registerMode ? '创建成员账号' : '登录实验室'}</h2>

          {registerMode && (
            <input
              type="text"
              className="input"
              placeholder="显示姓名"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          )}
          <input
            type="text"
            className="input"
            placeholder="用户名"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <input
            type="password"
            className="input"
            placeholder="密码（至少 8 位）"
            autoComplete={registerMode ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          {(error || message) && (
            <div className={`form-feedback ${error ? 'text-critical' : 'text-safe'}`}>{error || message}</div>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-lg full"
            disabled={busy || !username.trim() || !password}
          >
            {busy ? '处理中…' : registerMode ? '创建账号' : '登录监控台'}
          </button>

          <button
            type="button"
            className="btn btn-ghost full"
            disabled={busy}
            onClick={() => {
              setRegisterMode((v) => !v);
              setError('');
              setMessage('');
              setPassword('');
            }}
          >
            {registerMode ? '已有账号？返回登录' : '注册新成员'}
          </button>

          <hr className="divider" />
          <ServerPanel locked={busy} />
          <button type="button" className="login-sensor-entry" disabled={busy} onClick={onEnterSensorNode}>
            <span className="login-sensor-icon">
              <UiIcon name="waveform" size={18} />
            </span>
            <span className="login-sensor-copy">
              <strong>边缘传感节点模式</strong>
              <small>免登录，用 6 位配对码将本机变为传感器</small>
            </span>
            <UiIcon name="chevronRight" size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
