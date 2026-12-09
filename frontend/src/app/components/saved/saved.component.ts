import { Component, inject, signal, OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { SavedJobsService, SavedJob } from '../../services/saved-jobs.service';
import { AppliedJobsService } from '../../services/applied.service';
import { JobService } from '../../services/job.service';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-saved',
  standalone: true,
  imports: [RouterLink, DatePipe, FormsModule],
  template: `
    <div class="page-header">
      <h1>Saved Jobs</h1>
      <p>Bookmarked jobs you're interested in</p>
    </div>

    <!-- Import Job URL -->
    <div class="card import-card">
      <h3 style="font-size:0.9375rem;font-weight:600;margin:0 0 0.5rem;">Import Job from URL</h3>
      <div class="import-row">
        <input
          type="url"
          [(ngModel)]="importUrl"
          placeholder="Paste job posting URL..."
          class="import-input"
          (keydown.enter)="importJob()"
          [disabled]="importing()"
        />
        <button class="btn btn-primary btn-sm" (click)="importJob()" [disabled]="!importUrl || importing()">
          @if (importing()) { <span class="spinner" style="width:1rem;height:1rem;margin-right:0.25rem;"></span> }
          Import
        </button>
      </div>
      @if (importError()) {
        <p style="color:var(--color-danger);font-size:0.75rem;margin-top:0.5rem;">{{ importError() }}</p>
      }
      @if (importSuccess()) {
        <p style="color:var(--color-success);font-size:0.75rem;margin-top:0.5rem;">Job imported successfully!</p>
      }
    </div>

    <!-- Bulk Auto-Apply bar -->
    @if (selectedJobIds().length > 0) {
      <div class="bulk-bar">
        <span class="bulk-count">{{ selectedJobIds().length }} job(s) selected</span>
        <button class="btn btn-primary btn-sm" (click)="bulkAutoApply()" [disabled]="bulkApplying()">
          @if (bulkApplying()) { <span class="spinner" style="width:1rem;height:1rem;margin-right:0.25rem;"></span> }
          Bulk Auto-Apply
        </button>
        <button class="btn btn-secondary btn-sm" (click)="clearSelection()">Clear</button>
      </div>
    }
    @if (bulkMessage()) {
      <div class="bulk-message" [class]="bulkSuccess() ? 'bulk-ok' : 'bulk-err'">
        {{ bulkMessage() }}
      </div>
    }

    @if (loading()) {
      <div class="loading-center"><span class="spinner"></span></div>
    }

    @if (error()) {
      <div class="card" style="text-align:center; color: var(--color-danger);">
        <p>{{ error() }}</p>
      </div>
    }

    @if (!loading() && jobs().length === 0) {
      <div class="empty-state">
        <p>No saved jobs yet. Browse the dashboard and save jobs you're interested in.</p>
        <a routerLink="/dashboard" class="btn btn-primary" style="margin-top: 1rem;">Browse Jobs</a>
      </div>
    }

    @for (item of jobs(); track item.id) {
      <div class="card saved-card" [class.selected-card]="isSelected(item.jobId)">
        <div class="saved-header">
          <div class="saved-left">
            <!-- Multi-select checkbox -->
            <input
              type="checkbox"
              class="select-checkbox"
              [checked]="isSelected(item.jobId)"
              (change)="toggleSelect(item.jobId)"
            />
            <div class="saved-info">
              <a [routerLink]="['/jobs', item.jobId]" class="saved-title">{{ item.jobTitle }}</a>
              <p class="saved-company">{{ item.company }}</p>
              @if (item.location) {
                <p class="saved-location">{{ item.location }}</p>
              }
              <p class="saved-date">Saved {{ item.savedAt | date:'mediumDate' }}</p>
            </div>
          </div>
          <div class="saved-actions">
            @if (item.url) {
              <a [href]="item.url" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Apply on Site</a>
            }
            <button class="btn btn-secondary btn-sm" (click)="apply(item.jobId)">Mark Applied</button>
            <button class="btn btn-danger btn-sm" (click)="remove(item.jobId)">Remove</button>
          </div>
        </div>

        <div class="notes-section">
          @if (editingNotes() === item.jobId) {
            <textarea
              #notesInput
              class="notes-input"
              [value]="item.notes || ''"
              (blur)="saveNotes(item.jobId, notesInput.value)"
              (keydown.escape)="cancelEdit()"
              placeholder="Add notes..."
              rows="2"
            ></textarea>
          } @else {
            <p
              class="notes-text"
              [class.notes-empty]="!item.notes"
              (click)="startEdit(item.jobId)"
            >{{ item.notes || 'Click to add notes...' }}</p>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .saved-card {
      margin-bottom: 0.75rem;
      transition: border-color 0.15s;
    }
    .selected-card {
      border-color: var(--color-primary);
      background: rgba(59, 130, 246, 0.04);
    }
    .saved-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .saved-left {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      flex: 1;
      min-width: 0;
    }
    .select-checkbox {
      width: 18px;
      height: 18px;
      margin-top: 0.2rem;
      accent-color: var(--color-primary);
      cursor: pointer;
      flex-shrink: 0;
    }
    .saved-info {
      flex: 1;
      min-width: 0;
    }
    .saved-title {
      font-size: 1.0625rem;
      font-weight: 600;
      color: var(--color-text);
      text-decoration: none;
    }
    .saved-title:hover {
      color: var(--color-primary);
      text-decoration: underline;
    }
    .saved-company {
      font-size: 0.875rem;
      color: var(--color-text-secondary);
      margin-top: 0.125rem;
    }
    .saved-location {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      margin-top: 0.125rem;
    }
    .saved-date {
      font-size: 0.75rem;
      color: var(--color-text-secondary);
      margin-top: 0.25rem;
    }
    .saved-actions {
      display: flex;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .notes-section {
      margin-top: 0.75rem;
      padding-top: 0.75rem;
      border-top: 1px solid var(--color-border);
    }
    .notes-text {
      font-size: 0.8125rem;
      color: var(--color-text);
      cursor: pointer;
      padding: 0.375rem 0.5rem;
      border-radius: var(--radius);
      margin: 0;
      line-height: 1.5;
    }
    .notes-text:hover {
      background: var(--color-bg);
    }
    .notes-empty {
      color: var(--color-text-secondary);
      font-style: italic;
    }
    .notes-input {
      width: 100%;
      box-sizing: border-box;
      padding: 0.5rem;
      border: 1px solid var(--color-primary);
      border-radius: var(--radius);
      background: var(--color-card-bg);
      color: var(--color-text);
      font-family: inherit;
      font-size: 0.8125rem;
      resize: vertical;
      outline: none;
    }
    .btn-danger {
      background: var(--color-danger);
      color: #fff;
      border: none;
      cursor: pointer;
    }
    .btn-danger:hover {
      opacity: 0.9;
    }

    /* Bulk bar */
    .bulk-bar {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.625rem 1rem;
      background: var(--color-card-bg);
      border: 1px solid var(--color-primary);
      border-radius: var(--radius);
      margin-bottom: 0.75rem;
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .bulk-count {
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--color-text);
      flex: 1;
    }
    .bulk-message {
      padding: 0.5rem 0.75rem;
      border-radius: var(--radius);
      margin-bottom: 0.75rem;
      font-size: 0.8125rem;
    }
    .bulk-ok {
      background: rgba(34, 197, 94, 0.1);
      color: var(--color-success);
    }
    .bulk-err {
      background: rgba(239, 68, 68, 0.1);
      color: var(--color-danger);
    }

    @media (max-width: 640px) {
      .saved-header {
        flex-direction: column;
      }
      .saved-actions {
        width: 100%;
        flex-wrap: wrap;
      }
    }
    .import-card {
      margin-bottom: 1rem;
    }
    .import-row {
      display: flex;
      gap: 0.5rem;
      align-items: center;
    }
    .import-input {
      flex: 1;
      padding: 0.5rem 0.625rem;
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      background: var(--color-card-bg);
      color: var(--color-text);
      font-family: inherit;
      font-size: 0.875rem;
      outline: none;
    }
    .import-input:focus {
      border-color: var(--color-primary);
    }
  `],
})
export class SavedComponent implements OnInit {
  private savedService = inject(SavedJobsService);
  private appliedService = inject(AppliedJobsService);
  private jobService = inject(JobService);
  private http = inject(HttpClient);
  private router = inject(Router);

  jobs = signal<SavedJob[]>([]);
  loading = signal(true);
  error = signal('');
  editingNotes = signal<string | null>(null);
  importUrl = '';
  importing = signal(false);
  importError = signal('');
  importSuccess = signal(false);

  // Bulk select
  selectedJobIds = signal<string[]>([]);
  bulkApplying = signal(false);
  bulkMessage = signal('');
  bulkSuccess = signal(false);

  ngOnInit(): void {
    this.fetchJobs();
  }

  fetchJobs(): void {
    this.loading.set(true);
    this.error.set('');
    this.savedService.list().subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load saved jobs.');
      },
    });
  }

  // ── Bulk select ──────────────────────────────────────

  isSelected(jobId: string): boolean {
    return this.selectedJobIds().includes(jobId);
  }

  toggleSelect(jobId: string): void {
    this.selectedJobIds.update((ids) => {
      if (ids.includes(jobId)) {
        return ids.filter((id) => id !== jobId);
      }
      return [...ids, jobId];
    });
  }

  clearSelection(): void {
    this.selectedJobIds.set([]);
    this.bulkMessage.set('');
  }

  bulkAutoApply(): void {
    const ids = this.selectedJobIds();
    if (ids.length === 0 || this.bulkApplying()) return;

    this.bulkApplying.set(true);
    this.bulkMessage.set('');
    this.bulkSuccess.set(false);

    this.http
      .post<{ bulkTaskId: string; totalJobs: number }>(`${environment.apiUrl}/automation/bulk-start`, {
        jobIds: ids,
      })
      .subscribe({
        next: (res) => {
          this.bulkApplying.set(false);
          this.clearSelection();
          this.router.navigate(['/automation'], {
            queryParams: { taskId: res.bulkTaskId },
          });
        },
        error: (err) => {
          this.bulkApplying.set(false);
          this.bulkSuccess.set(false);
          this.bulkMessage.set(err?.error?.message || 'Failed to start bulk apply');
        },
      });
  }

  // ── Existing methods ────────────────────────────────

  startEdit(jobId: string): void {
    this.editingNotes.set(jobId);
    setTimeout(() => {
      const ta = document.querySelector('textarea.notes-input') as HTMLTextAreaElement;
      if (ta) ta.focus();
    }, 50);
  }

  cancelEdit(): void {
    this.editingNotes.set(null);
  }

  saveNotes(jobId: string, notes: string): void {
    this.editingNotes.set(null);
    this.savedService.updateNotes(jobId, notes).subscribe({
      next: (updated) => {
        this.jobs.update((list) =>
          list.map((j) => (j.jobId === jobId ? { ...j, notes: updated.notes } : j))
        );
      },
    });
  }

  apply(jobId: string): void {
    this.appliedService.apply(jobId).subscribe({
      next: () => {
        this.jobs.update((list) => list.filter((j) => j.jobId !== jobId));
      },
      error: (err) => {
        if (err?.status === 409) {
          this.jobs.update((list) => list.filter((j) => j.jobId !== jobId));
        }
      },
    });
  }

  remove(jobId: string): void {
    this.savedService.remove(jobId).subscribe({
      next: () => {
        this.jobs.update((list) => list.filter((j) => j.jobId !== jobId));
        // Also remove from selection if selected
        this.selectedJobIds.update((ids) => ids.filter((id) => id !== jobId));
      },
    });
  }

  importJob(): void {
    if (!this.importUrl) return;
    this.importing.set(true);
    this.importError.set('');
    this.importSuccess.set(false);
    this.jobService.importUrl(this.importUrl).subscribe({
      next: () => {
        this.importing.set(false);
        this.importSuccess.set(true);
        this.importUrl = '';
        this.fetchJobs();
        setTimeout(() => this.importSuccess.set(false), 3000);
      },
      error: (err) => {
        this.importing.set(false);
        this.importError.set(err?.error?.message || 'Failed to import job');
      },
    });
  }
}
