/**
 * 插件相关的 API 调用。
 *
 * 组件不直接写 HttpClient：请求路径、参数拼装、响应类型都收在这里，
 * 换接口路径时只改这一处。返回 Observable，由调用方 subscribe 并维护
 * loading / error 状态（第五章 P50）。
 */
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

/** 与 server/schemas.js 的 pluginRecordSchema 对应 */
export interface Manifest {
  id: string;
  name: string;
  version: string;
  protocolVersion: number;
  entry: string;
  permissions: string[];
  capabilities?: string[];
  description?: string;
}

export interface PluginRecord {
  id: string;
  manifest: Manifest;
  state: string;
  enabled: boolean;
  registeredAt: string;
  lastLoadedAt: string | null;
  failCount: number;
}

export interface PluginList {
  items: PluginRecord[];
  page: number;
  pageSize: number;
  total: number;
}

export interface RunEvent {
  id: string;
  type: string;
  pluginId: string | null;
  level: string;
  detail: unknown;
  at: string;
}

export interface EventList {
  items: RunEvent[];
  total: number;
}

/** 统一错误模型（ARCHITECTURE §7） */
export interface ApiError {
  code: string;
  message: string;
  details?: Array<{ field: string; message: string }>;
  requestId: string;
}

/** 注册表单的提交模型：字段与 manifest.schema.json 一一对应 */
export interface RegisterRequest {
  id: string;
  name: string;
  version: string;
  protocolVersion: number;
  entry: string;
  permissions: string[];
  description: string;
}

@Injectable({ providedIn: 'root' })
export class PluginService {
  private readonly http = inject(HttpClient);

  list(): Observable<PluginList> {
    return this.http.get<PluginList>('/api/plugins?pageSize=100');
  }

  /** 装载前重新拉原始清单，不复用列表里的副本 */
  manifest(id: string): Observable<Manifest> {
    return this.http.get<Manifest>(`/api/plugins/${encodeURIComponent(id)}/manifest`);
  }

  setEnabled(id: string, enabled: boolean): Observable<PluginRecord> {
    return this.http.patch<PluginRecord>(`/api/plugins/${encodeURIComponent(id)}`, { enabled });
  }

  register(body: RegisterRequest): Observable<PluginRecord> {
    return this.http.post<PluginRecord>('/api/plugins', body);
  }

  latestEvent(): Observable<EventList> {
    return this.http.get<EventList>('/api/events?limit=1');
  }
}
