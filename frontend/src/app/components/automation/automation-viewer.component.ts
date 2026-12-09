import { Component, inject, signal, OnDestroy, OnInit } from '@angular/core';
import { DatePipe, NgClass } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { environment } from '../../../environments/environment';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';

interface StatusLogEntry {
  timestamp: number;
  type: 'status' | 'screenshot' | 'result' | 'error';
  message: string;
  step?: number;
}

interface AgentResult {
  status: 'success' | 'partial' | 'failed';
  stepsTaken: number;
  fieldsFilled: string[];
  screenshots: string[];
  errors: string[];
  summary?: string;
}

@Component({
  selector: 'app-automation-viewer',
  standalone: true,
  imports: [NgClass, FormsModule, DatePipe],
  templateUrl: './automation-viewer.component.html',
  styleUrls: ['./automation-viewer.component.scss'],
})
export class AutomationViewerComponent implements OnInit, OnDestroy {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private auth = inject(AuthService);

  url = '';
  customInstructions = '';
  maxSteps = signal(20);

  taskId = signal<string | null>(null);
  status = signal<string>('');
  message = signal<string>('');
  isRunning = signal(false);

  currentScreenshot = signal<string | null>(null);
  screenshots = signal<string[]>([]);
  statusLog = signal<StatusLogEntry[]>([]);
  result = signal<AgentResult | null>(null);

  private eventSource: EventSource | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  // Workday login (stored encrypted server-side, reused across tenants)
  wdHasCreds = signal(false);
  wdEmail = signal<string>('');
  wdEmailInput = '';
  wdPassword = '';
  wdEditing = signal(false);
  wdSaving = signal(false);
  wdMsg = signal<string>('');

  private loadWorkdayCreds(): void {
    this.http.get<{ hasCredentials: boolean; email: string | null }>(`${environment.apiUrl}/automation/workday-credentials`)
      .subscribe({
        next: (r) => {
          this.wdHasCreds.set(r.hasCredentials);
          this.wdEmail.set(r.email || '');
          this.wdEmailInput = r.email || '';
        },
        error: () => { /* not fatal */ },
      });
  }

  saveWorkdayLogin(): void {
    if (!this.wdPassword) return;
    this.wdSaving.set(true);
    this.wdMsg.set('');
    this.http.put<{ saved: boolean; email: string }>(`${environment.apiUrl}/automation/workday-credentials`,
      { email: this.wdEmailInput || undefined, password: this.wdPassword })
      .subscribe({
        next: (r) => {
          this.wdHasCreds.set(true);
          this.wdEmail.set(r.email);
          this.wdEditing.set(false);
          this.wdPassword = '';
          this.wdSaving.set(false);
          this.wdMsg.set('Workday login saved (encrypted).');
        },
        error: (err) => {
          this.wdSaving.set(false);
          this.wdMsg.set(err?.error?.error || err?.error?.message || 'Failed to save Workday login');
        },
      });
  }

  ngOnInit(): void {
    this.loadWorkdayCreds();
    const params = this.route.snapshot.queryParams;
    if (params['taskId']) {
      this.taskId.set(params['taskId']);
      this.url = params['url'] || '';
      this.status.set('running');
      this.message.set('Connecting...');
      this.isRunning.set(true);
      this.addLog('status', 'Reconnecting to running task', 0);
      this.connectSSE(params['taskId']);
    }
  }

  start(): void {
    if (!this.url) return;

    this.result.set(null);
    this.screenshots.set([]);
    this.currentScreenshot.set(null);
    this.statusLog.set([]);

    this.http
      .post<{ taskId: string }>(`${environment.apiUrl}/automation/start`, {
        url: this.url,
        customInstructions: this.customInstructions || undefined,
        maxSteps: this.maxSteps(),
      })
      .subscribe({
        next: (res) => {
          this.taskId.set(res.taskId);
          this.status.set('starting');
          this.message.set('Starting...');
          this.isRunning.set(true);
          this.addLog('status', 'Starting automation task', 0);
          this.connectSSE(res.taskId);
        },
        error: (err) => {
          this.status.set('error');
          this.message.set(err?.error?.message || 'Failed to start automation');
          this.addLog('error', 'Failed to start: ' + (err?.error?.message || 'Unknown error'));
        },
      });
  }

  stop(): void {
    const id = this.taskId();
    if (!id) return;
    this.http.post(`${environment.apiUrl}/automation/stop/${id}`, {}).subscribe({
      next: () => {
        this.status.set('stopped');
        this.isRunning.set(false);
        this.addLog('status', 'Stopped by user');
        this.disconnectSSE();
      },
      error: () => {
        this.isRunning.set(false);
        this.disconnectSSE();
      },
    });
  }

  viewScreenshot(base64: string): void {
    // Open screenshot in new tab
    const win = window.open('', '_blank');
    if (win) {
      win.document.write(`<img src="data:image/png;base64,${base64}" style="max-width:100%;height:auto;" />`);
    }
  }

  private connectSSE(taskId: string): void {
    this.disconnectSSE();
    // EventSource can't send an Authorization header, so pass the JWT as a
    // query-string token (the backend's SSE route accepts it there).
    const token = this.auth.getToken() || '';
    const es = new EventSource(
      `${environment.apiUrl}/automation/status/${taskId}?token=${encodeURIComponent(token)}`
    );
    this.eventSource = es;

    // Named events
    es.addEventListener('status', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        this.status.set(data.status || 'running');
        this.message.set(data.message || '');
        if (data.step) {
          this.addLog('status', data.message, data.step);
        } else {
          this.addLog('status', data.message);
        }
        if (data.status === 'completed' || data.status === 'error' || data.status === 'stopped') {
          // Don't stop yet — wait for result event
        }
      } catch { /* ignore parse errors */ }
    });

    es.addEventListener('screenshot', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data.screenshot) {
          this.currentScreenshot.set(data.screenshot);
          this.screenshots.update((arr) => [...arr, data.screenshot]);
          this.addLog('screenshot', 'Screenshot captured');
        }
      } catch { /* ignore */ }
    });

    es.addEventListener('result', (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data.result) {
          this.result.set(data.result as AgentResult);
          this.isRunning.set(false);
          this.addLog('result', 'Automation complete. Status: ' + data.result.status);
          this.stopPolling();
          this.disconnectSSE();
        }
      } catch { /* ignore */ }
    });

    // Fallback: onmessage for older-style events
    es.onmessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        this.status.set(data.status);
        this.message.set(data.message || '');
        if (data.status === 'completed' || data.status === 'error' || data.status === 'stopped') {
          this.isRunning.set(false);
          this.disconnectSSE();
        }
      } catch { /* ignore parse errors */ }
    };

    es.onerror = () => {
      this.disconnectSSE();
      const id = this.taskId();
      // The task keeps running server-side even if the stream drops. Fall back
      // to polling instead of giving up, unless we already have a final result.
      if (id && this.isRunning() && !this.result()) {
        this.startPolling(id);
      } else {
        this.isRunning.set(false);
      }
    };
  }

  /** Polling fallback for when the SSE stream can't stay up. Hits the
   *  server-side polling endpoint (authenticated via the HttpClient
   *  interceptor) until the task reaches a terminal state. */
  private startPolling(taskId: string): void {
    if (this.pollTimer) return;
    this.addLog('status', 'Live stream unavailable — polling for updates');
    this.pollTimer = setInterval(() => {
      this.http.get<any>(`${environment.apiUrl}/automation/task/${taskId}`).subscribe({
        next: (t) => {
          this.status.set(t.status);
          this.message.set(t.message || '');
          if (Array.isArray(t.screenshots) && t.screenshots.length) {
            this.currentScreenshot.set(t.screenshots[t.screenshots.length - 1]);
            this.screenshots.set(t.screenshots);
          }
          if (t.result) this.result.set(t.result as AgentResult);
          if (t.status === 'completed' || t.status === 'error' || t.status === 'stopped') {
            this.isRunning.set(false);
            this.addLog('result', 'Automation finished. Status: ' + t.status);
            this.stopPolling();
          }
        },
        error: () => {
          // task gone (TTL-reaped) or unreachable — stop trying
          this.isRunning.set(false);
          this.stopPolling();
        },
      });
    }, 3000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private disconnectSSE(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  private addLog(type: StatusLogEntry['type'], message: string, step?: number): void {
    this.statusLog.update((log) => [
      ...log,
      { timestamp: Date.now(), type, message, step },
    ]);
  }

  ngOnDestroy(): void {
    this.disconnectSSE();
    this.stopPolling();
  }
}
