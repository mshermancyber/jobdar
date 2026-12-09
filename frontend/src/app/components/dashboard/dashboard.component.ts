import { Component, inject, signal, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { JobService, Job } from '../../services/job.service';
import { SavedJobsService } from '../../services/saved-jobs.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RouterLink, DatePipe],
  template: `
    <div class="page-header">
      <h1>Job Feed</h1>
      <p>Ranked by match score based on your resume</p>
    </div>

    <div class="search-bar">
      <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input
        #searchBox
        type="text"
        class="search-input"
        placeholder="Search by title, company, or location..."
        (input)="onSearchInput($event)"
      />
      @if (searchQuery()) {
        <button class="search-clear" (click)="clearSearch(searchBox)" title="Clear search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      }
    </div>

    <div class="freshness-chips">
      <button class="chip" [class.chip-active]="freshness() === 0" (click)="setFreshness(0)">All</button>
      <button class="chip" [class.chip-active]="freshness() === 24" (click)="setFreshness(24)">New today</button>
      <button class="chip" [class.chip-active]="freshness() === 72" (click)="setFreshness(72)">Last 3 days</button>
      <button class="chip" [class.chip-active]="freshness() === 168" (click)="setFreshness(168)">This week</button>
      <span class="freshness-hint">{{ freshness() === 0 ? 'Sorted by match score' : 'Newest first' }}</span>
    </div>

    @if (loading()) {
      <div class="loading-center">
        <span class="spinner"></span>
      </div>
    }

    @if (error()) {
      <div class="card" style="text-align:center; color: var(--color-danger);">
        <p>{{ error() }}</p>
        <button class="btn btn-secondary btn-sm" (click)="fetchJobs()" style="margin-top:0.75rem;">Retry</button>
      </div>
    }

    @if (!loading() && !error() && jobs().length === 0) {
      <div class="empty-state">
        <p>No jobs found. Upload your resume to get personalized matches.</p>
        <a routerLink="/resume" class="btn btn-primary" style="margin-top: 1rem;">Upload Resume</a>
      </div>
    }

    <div class="job-grid">
      @for (job of jobs(); track job.id) {
        <a [routerLink]="['/jobs', job.id]" class="job-card card">
          <button class="hide-btn" (click)="hideJob($event, job.id)" title="Hide this job">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
          <button class="save-btn" (click)="saveJob($event, job.id)" title="Save/bookmark this job">
            @if (savedJobIds().includes(job.id)) {
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            } @else {
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            }
          </button>
          <div class="job-card-header">
            <div>
              <h2 class="job-title">
                @if (isNew(job)) { <span class="new-badge">NEW</span> }
                {{ job.title }}
              </h2>
              <p class="job-company">{{ job.company }}</p>
            </div>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:0.25rem;">
              <span class="match-badge" [class]="scoreClass(job.matchScore)">
                {{ job.matchScore }}%
              </span>
              @if (job.aiScore) {
                <span class="ai-badge" title="{{ job.aiReasoning || 'AI score' }}">
                  AI: {{ job.aiScore }}%
                </span>
              }
              @if (job.requiredYears) {
                <span class="exp-badge" [class.exp-red]="job.aiScore && job.aiScore < 50">
                  {{ job.requiredYears }}+ yrs
                </span>
              }
            </div>
          </div>
          <p class="job-location">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
            {{ job.location }}
            @if (job.sector) {
              <span class="job-sector">· {{ job.sector }}</span>
            }
          </p>
          @if (job.salaryMin && job.salaryMax) {
            <p class="job-salary">
              {{ formatSalary(job.salaryMin) }}–{{ formatSalary(job.salaryMax) }}
              @if (job.salarySource === 'ai_estimate') { <span class="salary-est">est.</span> }
            </p>
          }
          @if (job.matchedSkills && job.matchedSkills.length > 0) {
            <div class="job-skills">
              @for (skill of job.matchedSkills.slice(0, 4); track skill) {
                <span class="skill-tag">{{ skill }}</span>
              }
              @if (job.matchedSkills.length > 4) {
                <span class="skill-tag skill-more">+{{ job.matchedSkills.length - 4 }} more</span>
              }
            </div>
          }
          <div class="job-card-footer">
            <span class="job-date">{{ job.createdAt | date:'mediumDate' }}</span>
            <span class="job-source">{{ job.source }}</span>
          </div>
        </a>
      }
    </div>

    @if (totalPages() > 1) {
      <div class="pagination">
        <button
          class="btn btn-secondary btn-sm"
          [disabled]="page() <= 1"
          (click)="goToPage(page() - 1)"
        >Previous</button>
        <span class="page-info">Page {{ page() }} of {{ totalPages() }}</span>
        <button
          class="btn btn-secondary btn-sm"
          [disabled]="page() >= totalPages()"
          (click)="goToPage(page() + 1)"
        >Next</button>
      </div>
    }
  `,
  styles: [`
    .freshness-chips {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 1rem;
      flex-wrap: wrap;
    }
    .chip {
      background: var(--color-surface, #1a1f2e);
      border: 1px solid var(--color-border, #2a3142);
      color: var(--color-text-secondary, #9aa4b8);
      padding: 0.3rem 0.75rem;
      border-radius: 999px;
      font-size: 0.8125rem;
      cursor: pointer;
      transition: all 0.15s;
    }
    .chip:hover { border-color: var(--color-primary, #6ea8fe); }
    .chip-active {
      background: var(--color-primary, #6ea8fe);
      border-color: var(--color-primary, #6ea8fe);
      color: #fff;
    }
    .freshness-hint {
      font-size: 0.75rem;
      color: var(--color-text-secondary, #6b7280);
      margin-left: auto;
    }
    .new-badge {
      display: inline-block;
      background: #22c55e;
      color: #04120a;
      font-size: 0.625rem;
      font-weight: 700;
      letter-spacing: 0.03em;
      padding: 0.1rem 0.35rem;
      border-radius: 4px;
      vertical-align: middle;
      margin-right: 0.4rem;
    }
    .job-salary {
      font-size: 0.8125rem;
      color: #4ade80;
      margin: 0.25rem 0 0;
      font-weight: 600;
    }
    .salary-est {
      color: var(--color-text-secondary, #9aa4b8);
      font-weight: 400;
      font-style: italic;
    }
    .search-bar {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      background: var(--color-card-bg);
      border: 1px solid var(--color-border);
      border-radius: 0.5rem;
      padding: 0.5rem 0.75rem;
      margin-bottom: 1rem;
      transition: border-color 0.15s ease;
    }

    .search-bar:focus-within {
      border-color: var(--color-primary);
    }

    .search-icon {
      flex-shrink: 0;
      color: var(--color-text-secondary);
    }

    .search-input {
      flex: 1;
      border: none;
      outline: none;
      background: transparent;
      color: var(--color-text);
      font-size: 0.875rem;
      font-family: inherit;
      padding: 0;
    }

    .search-input::placeholder {
      color: var(--color-text-secondary);
    }

    .search-clear {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      width: 1.5rem;
      height: 1.5rem;
      padding: 0;
      border: none;
      border-radius: 9999px;
      background: transparent;
      color: var(--color-text-secondary);
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease;
    }

    .search-clear:hover {
      background: var(--color-border);
      color: var(--color-text);
    }

    .job-grid {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }

    .job-card {
      display: block;
      text-decoration: none;
      color: inherit;
      transition: box-shadow 0.15s ease, transform 0.15s ease;
      position: relative;
    }

    .job-card:hover {
      text-decoration: none;
      transform: translateY(-1px);
      box-shadow: var(--shadow-md);
    }

    .hide-btn {
      position: absolute;
      top: 0.5rem;
      right: 0.5rem;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
      border: none;
      border-radius: 9999px;
      background: transparent;
      color: var(--color-text-secondary);
      cursor: pointer;
      opacity: 0;
      transition: opacity 0.15s ease, background 0.15s ease, color 0.15s ease;
      z-index: 2;
    }

    .job-card:hover .hide-btn {
      opacity: 1;
    }

    .hide-btn:hover {
      background: var(--color-danger);
      color: #fff;
    }

    .save-btn {
      position: absolute;
      top: 0.5rem;
      right: 2.5rem;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
      border: none;
      border-radius: 9999px;
      background: transparent;
      color: var(--color-text-secondary);
      cursor: pointer;
      opacity: 0;
      transition: opacity 0.15s ease, background 0.15s ease, color 0.15s ease;
      z-index: 2;
    }

    .job-card:hover .save-btn {
      opacity: 1;
    }

    .save-btn:hover {
      background: var(--color-primary-light);
      color: var(--color-primary);
    }

    .job-card-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      margin-bottom: 0.5rem;
    }

    .job-title {
      font-size: 1.0625rem;
      font-weight: 600;
      color: var(--color-text);
      margin: 0;
    }

    .job-company {
      font-size: 0.875rem;
      color: var(--color-text-secondary);
      margin-top: 0.125rem;
    }

    .job-location {
      display: flex;
      align-items: center;
      gap: 0.375rem;
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      margin-bottom: 0.625rem;
    }

    .job-sector {
      color: var(--color-text-secondary);
    }

    .job-skills {
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem;
      margin-bottom: 0.75rem;
    }

    .skill-tag {
      display: inline-block;
      padding: 0.1875rem 0.5rem;
      font-size: 0.75rem;
      font-weight: 500;
      background: var(--color-primary-light);
      color: var(--color-primary);
      border-radius: 9999px;
    }

    .skill-more {
      background: var(--color-bg);
      color: var(--color-text-secondary);
    }

    .job-card-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 0.75rem;
      color: var(--color-text-secondary);
    }

    .job-salary {
      color: var(--color-success);
      font-weight: 600;
    }

    .match-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 3.25rem;
      padding: 0.25rem 0.625rem;
      font-size: 0.8125rem;
      font-weight: 700;
      border-radius: 9999px;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .match-green {
      background: rgba(34, 197, 94, 0.15);
      color: #4ade80;
    }

    .match-yellow {
      background: rgba(234, 179, 8, 0.15);
      color: #facc15;
    }

    .match-gray {
      background: rgba(148, 163, 184, 0.12);
      color: var(--color-text-secondary);
    }

    :host-context([data-theme="light"]) .match-green { background: #dcfce7; color: #166534; }
    :host-context([data-theme="light"]) .match-yellow { background: #fef9c3; color: #854d0e; }
    :host-context([data-theme="light"]) .match-gray { background: #f1f5f9; color: #475569; }

    .ai-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0.15rem 0.5rem;
      font-size: 0.6875rem;
      font-weight: 600;
      border-radius: 9999px;
      background: rgba(59, 130, 246, 0.15);
      color: #60a5fa;
      cursor: help;
    }

    .exp-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0.15rem 0.5rem;
      font-size: 0.6875rem;
      font-weight: 600;
      border-radius: 9999px;
      background: rgba(148, 163, 184, 0.12);
      color: var(--color-text-secondary);
    }

    .exp-red {
      background: rgba(239, 68, 68, 0.15);
      color: #f87171;
    }

    .pagination {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 1rem;
      margin-top: 1.5rem;
    }

    .page-info {
      font-size: 0.875rem;
      color: var(--color-text-secondary);
    }

    @media (max-width: 640px) {
      .job-title {
        font-size: 0.9375rem;
      }
      .match-badge {
        min-width: 2.75rem;
        font-size: 0.75rem;
        padding: 0.1875rem 0.5rem;
      }
    }
  `],
})
export class DashboardComponent implements OnInit {
  private jobService = inject(JobService);
  private savedJobsService = inject(SavedJobsService);

  jobs = signal<Job[]>([]);
  loading = signal(true);
  error = signal('');
  page = signal(1);
  totalPages = signal(1);
  searchQuery = signal('');
  freshness = signal(0); // hours; 0 = all
  savedJobIds = signal<string[]>([]);
  private readonly limit = 10;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.fetchJobs();
    this.fetchSavedJobIds();
  }

  fetchSavedJobIds(): void {
    this.savedJobsService.list().subscribe({
      next: (saved) => {
        this.savedJobIds.set(saved.map((s) => s.jobId));
      },
    });
  }

  fetchJobs(): void {
    this.loading.set(true);
    this.error.set('');

    const search = this.searchQuery();
    const fresh = this.freshness();
    this.jobService.getJobs({ page: this.page(), limit: this.limit, sort: 'match_score', ...(search ? { search } : {}), ...(fresh ? { newSince: fresh } : {}) }).subscribe({
      next: (res) => {
        this.jobs.set(res.jobs);
        this.totalPages.set(res.totalPages);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load jobs.');
      },
    });
  }

  goToPage(p: number): void {
    this.page.set(p);
    this.fetchJobs();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  setFreshness(hours: number): void {
    this.freshness.set(hours);
    this.page.set(1);
    this.fetchJobs();
  }

  isNew(job: Job): boolean {
    if (!job.createdAt) return false;
    const age = Date.now() - new Date(job.createdAt).getTime();
    return age < 24 * 60 * 60 * 1000;
  }

  formatSalary(n: number): string {
    return n >= 1000 ? '$' + Math.round(n / 1000) + 'k' : '$' + n;
  }

  scoreClass(score: number): string {
    if (score >= 80) return 'match-green';
    if (score >= 60) return 'match-yellow';
    return 'match-gray';
  }

  hideJob(event: Event, jobId: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.jobService.hideJob(jobId).subscribe({
      next: () => {
        this.jobs.update((list) => list.filter((j) => j.id !== jobId));
      },
      error: (err) => {
        console.error('Failed to hide job:', err);
      },
    });
  }

  saveJob(event: Event, jobId: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.savedJobsService.save(jobId).subscribe({
      next: () => {
        this.savedJobIds.update((ids) => [...ids, jobId]);
        this.jobs.update((list) => list.filter((j) => j.id !== jobId));
      },
      error: (err) => {
        console.error('Failed to save job:', err);
      },
    });
  }

  onSearchInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value;
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => {
      this.searchQuery.set(value);
      this.page.set(1);
      this.fetchJobs();
    }, 300);
  }

  clearSearch(input: HTMLInputElement): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    input.value = '';
    this.searchQuery.set('');
    this.page.set(1);
    this.fetchJobs();
  }
}
