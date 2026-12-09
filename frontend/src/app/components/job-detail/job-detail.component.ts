import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { JobService, Job } from '../../services/job.service';
import { AppliedJobsService } from '../../services/applied.service';
import { SavedJobsService } from '../../services/saved-jobs.service';
import { ProfileCompletenessService, CompletenessCheck } from '../../services/profile-completeness.service';
import { ApplicationSheetComponent } from '../automation/application-sheet.component';
import { TailorService, ResumeAdvice } from '../../services/tailor.service';

@Component({
  selector: 'app-job-detail',
  standalone: true,
  imports: [RouterLink, DatePipe, ApplicationSheetComponent],
  template: `
    <a routerLink="/dashboard" class="back-link">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
      Back to feed
    </a>

    @if (loading()) {
      <div class="loading-center"><span class="spinner"></span></div>
    }

    @if (error()) {
      <div class="card" style="text-align:center; color: var(--color-danger);">
        <p>{{ error() }}</p>
        <a routerLink="/dashboard" class="btn btn-secondary btn-sm" style="margin-top:0.75rem;">Go back</a>
      </div>
    }

    @if (job()) {
      <div class="card job-header-card">
        <div class="job-header">
          <div>
            <h1 class="job-title">{{ job()!.title }}</h1>
            <p class="job-company">{{ job()!.company }}</p>
            <p class="job-location">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
              {{ job()!.location }}
              @if (job()!.sector) { · {{ job()!.sector }} }
            </p>
          </div>
          <div class="match-score" [class]="scoreClass(job()!.matchScore)">
            <span class="match-number">{{ job()!.matchScore }}%</span>
            <span class="match-label">Match</span>
          </div>
        </div>

        <p class="job-date">Posted {{ job()!.postedAt || job()!.createdAt | date:'mediumDate' }}</p>

        @if (job()!.salaryMin && job()!.salaryMax) {
          <p class="job-salary">
            {{ formatSalary(job()!.salaryMin!) }}–{{ formatSalary(job()!.salaryMax!) }}
            @if (job()!.salarySource === 'ai_estimate') { <span class="salary-est">est.</span> }
          </p>
        }

        <div style="display: flex; gap: 0.75rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;">
          @if (job()!.url) {
            <a [href]="job()!.url" target="_blank" rel="noopener" class="btn btn-primary">
              Apply on Company Site
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-left: 0.25rem;"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            </a>
          }
          @if (!applied()) {
            <button class="btn btn-secondary" (click)="apply()" [disabled]="applying()">
              @if (applying()) { <span class="spinner"></span> }
              Mark Applied
            </button>
            <button class="btn btn-secondary btn-sm" (click)="toggleSave()" [disabled]="saving()">
              {{ saved() ? 'Unsave' : 'Save Job' }}
            </button>
            <button class="btn btn-secondary btn-sm" (click)="dismiss()" [disabled]="dismissing()"
                    title="Hide this job from your feed">
              {{ dismissing() ? 'Dismissing…' : 'Dismiss' }}
            </button>
            @if (job()!.url) {
              <button class="btn btn-primary btn-sm" (click)="showAutoApplySheet.set(true)">
                Auto-Apply
              </button>
            }
          } @else {
            <div class="applied-badge">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
              Applied
            </div>
          }
        </div>

        @if (showCompleteness()) {
          <div class="card completeness-warning" style="margin-top:1rem; padding:0.75rem;">
            <p style="margin:0; font-size:0.8125rem;">
              <strong>⚠ Profile incomplete ({{ completeness()?.completenessPercent }}%)</strong>
              — Missing: {{ completeness()?.missingFields?.join(', ') }}
            </p>
            <a routerLink="/profile" class="btn btn-secondary btn-sm" style="margin-top:0.5rem;">Complete Profile</a>
          </div>
        }
      </div>

      <!-- Job Description -->
      <div class="card" style="margin-top: 1rem;">
        <div class="desc-header">
          <h2 class="section-title" style="margin:0;">Description</h2>
          <button class="btn btn-secondary btn-sm" (click)="refreshDescription()" [disabled]="refreshing()"
                  title="Re-fetch this description from the original job link and recompute salary">
            @if (refreshing()) { Refreshing… } @else { ⟳ Refresh from source }
          </button>
        </div>
        @if (refreshError()) { <p class="tailor-error">{{ refreshError() }}</p> }
        @if (refreshNote()) { <p class="refresh-note">{{ refreshNote() }}</p> }
        <div class="job-description" [innerHTML]="formattedDescription()"></div>
      </div>

      <!-- Match Breakdown -->
      <div class="card" style="margin-top: 1rem;">
        <h2 class="section-title">Match Breakdown</h2>

        @if (job()!.reasoning) {
          <p class="reasoning">{{ job()!.reasoning }}</p>
        }

        @if (job()!.matchedSkills && job()!.matchedSkills.length) {
          <div class="match-section">
            <h3 class="match-subtitle match-subtitle-green">Matched Skills</h3>
            <div class="skill-list">
              @for (skill of job()!.matchedSkills; track skill) {
                <div class="skill-item">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  <span>{{ skill }}</span>
                </div>
              }
            </div>
          </div>
        }

        @if (job()!.missingSkills && job()!.missingSkills.length) {
          <div class="match-section">
            <h3 class="match-subtitle match-subtitle-red">Missing Skills</h3>
            <div class="skill-list">
              @for (skill of job()!.missingSkills; track skill) {
                <div class="skill-item">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  <span>{{ skill }}</span>
                </div>
              }
            </div>
          </div>
        }
      </div>

      <!-- Tailor (AI cover letter + resume advice) -->
      <div class="card" style="margin-top: 1rem;">
        <h2 class="section-title">Tailor</h2>
        <div class="tailor-actions">
          <button class="btn btn-primary btn-sm" (click)="draftCoverLetter()" [disabled]="tailorLoading()">
            @if (tailorLoading() === 'cover') { Generating… } @else { Draft Cover Letter }
          </button>
          <button class="btn btn-secondary btn-sm" (click)="getResumeAdvice()" [disabled]="tailorLoading()">
            @if (tailorLoading() === 'resume') { Analyzing… } @else { Resume Advice }
          </button>
          @if (coverLetter() || resumeAdvice()) {
            <button class="btn btn-secondary btn-sm" (click)="regenerateTailor()" [disabled]="tailorLoading()">Regenerate</button>
          }
        </div>

        @if (tailorError()) {
          <p class="tailor-error">{{ tailorError() }}</p>
        }

        @if (coverLetter()) {
          <div class="tailor-result">
            <div class="tailor-result-head">
              <h3 class="match-subtitle">Cover Letter Draft</h3>
              <button class="btn btn-secondary btn-sm" (click)="copyCoverLetter()">{{ copied() ? 'Copied ✓' : 'Copy' }}</button>
            </div>
            <pre class="cover-letter">{{ coverLetter() }}</pre>
          </div>
        }

        @if (resumeAdvice(); as advice) {
          <div class="tailor-result">
            @if (advice.emphasize.length) {
              <h3 class="match-subtitle match-subtitle-green">Emphasize these for this job</h3>
              <ul class="advice-list">
                @for (item of advice.emphasize; track item) { <li>{{ item }}</li> }
              </ul>
            }
            @if (advice.addIfTrue.length) {
              <h3 class="match-subtitle">Add to your resume — only if true</h3>
              <ul class="advice-list">
                @for (item of advice.addIfTrue; track item) { <li>{{ item }}</li> }
              </ul>
            }
            @if (advice.rewrites.length) {
              <h3 class="match-subtitle">Suggested bullet rewrites</h3>
              @for (rw of advice.rewrites; track rw.suggested) {
                <div class="rewrite-item">
                  @if (rw.original) { <div class="rewrite-original">{{ rw.original }}</div> }
                  <div class="rewrite-suggested">{{ rw.suggested }}</div>
                </div>
              }
            }
          </div>
        }
      </div>
    }

    <!-- Auto-Apply Sheet -->
    @if (showAutoApplySheet()) {
      <app-application-sheet
        [url]="job()?.url || ''"
        [jobId]="job()?.id || ''"
        (closeSheet)="showAutoApplySheet.set(false)"
        (taskStarted)="onTaskStarted($event)"
      ></app-application-sheet>
    }
  `,
  styles: [`
    .back-link {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      font-size: 0.875rem;
      color: var(--color-primary);
      margin-bottom: 1rem;
      font-weight: 500;
    }
    .back-link:hover {
      text-decoration: underline;
    }

    .job-header-card {
      margin-top: 0.5rem;
    }
    .job-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
    }
    .job-title {
      font-size: 1.375rem;
      font-weight: 700;
      color: var(--color-text);
    }
    .job-company {
      font-size: 1rem;
      color: var(--color-text-secondary);
      margin-top: 0.125rem;
    }
    .job-location {
      display: flex;
      align-items: center;
      gap: 0.375rem;
      font-size: 0.875rem;
      color: var(--color-text-secondary);
      margin-top: 0.5rem;
    }
    .job-salary {
      font-size: 1rem;
      font-weight: 600;
      color: var(--color-success);
      margin-top: 0.5rem;
    }
    .salary-est {
      font-size: 0.8125rem;
      font-weight: 400;
      font-style: italic;
      color: var(--color-text-secondary);
    }
    .job-date {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      margin-top: 0.25rem;
    }

    .match-score {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0.75rem 1rem;
      border-radius: var(--radius-lg);
      min-width: 5rem;
      flex-shrink: 0;
    }
    .match-green { background: rgba(34, 197, 94, 0.15); color: #4ade80; }
    .match-yellow { background: rgba(234, 179, 8, 0.15); color: #facc15; }
    .match-gray { background: rgba(148, 163, 184, 0.12); color: var(--color-text-secondary); }
    :host-context([data-theme="light"]) .match-green { background: #dcfce7; color: #166534; }
    :host-context([data-theme="light"]) .match-yellow { background: #fef9c3; color: #854d0e; }
    :host-context([data-theme="light"]) .match-gray { background: #f1f5f9; color: #475569; }
    .match-number {
      font-size: 1.5rem;
      font-weight: 700;
    }
    .match-label {
      font-size: 0.6875rem;
      text-transform: uppercase;
      font-weight: 600;
      letter-spacing: 0.05em;
    }

    .applied-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      margin-top: 1rem;
      padding: 0.5rem 1rem;
      background: rgba(34, 197, 94, 0.15);
      color: #4ade80;
      font-weight: 600;
      font-size: 0.875rem;
      border-radius: var(--radius);
    }
    :host-context([data-theme="light"]) .applied-badge { background: #dcfce7; color: #166534; }

    .completeness-warning {
      border-left: 3px solid var(--color-warning);
      background: rgba(234, 179, 8, 0.08);
    }

    .desc-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
    }
    .refresh-note {
      font-size: 0.8125rem;
      color: #4ade80;
      margin: 0 0 0.5rem;
    }

    .section-title {
      font-size: 1.0625rem;
      font-weight: 600;
      color: var(--color-text);
      margin-bottom: 0.75rem;
    }
    .job-description {
      font-size: 0.9375rem;
      line-height: 1.7;
      color: var(--color-text);
      overflow-wrap: break-word;
    }
    .job-description ::ng-deep h1,
    .job-description ::ng-deep h2,
    .job-description ::ng-deep h3,
    .job-description ::ng-deep h4 {
      font-size: 1.0625rem;
      font-weight: 600;
      color: var(--color-text);
      margin: 1.25rem 0 0.5rem;
    }
    .job-description ::ng-deep p {
      margin: 0 0 0.75rem;
    }
    .job-description ::ng-deep ul,
    .job-description ::ng-deep ol {
      margin: 0.5rem 0 0.75rem;
      padding-left: 1.5rem;
    }
    .job-description ::ng-deep li {
      margin-bottom: 0.35rem;
    }
    .job-description ::ng-deep a {
      color: var(--color-primary, #6ea8fe);
    }
    .reasoning {
      font-size: 0.875rem;
      color: var(--color-text-secondary);
      line-height: 1.6;
      margin-bottom: 1rem;
      padding: 0.75rem;
      background: var(--color-bg);
      border-radius: var(--radius);
    }
    .match-section {
      margin-top: 1rem;
    }
    .match-subtitle {
      font-size: 0.8125rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.025em;
      margin-bottom: 0.5rem;
    }
    .match-subtitle-green { color: #4ade80; }
    .match-subtitle-red { color: #f87171; }
    :host-context([data-theme="light"]) .match-subtitle-green { color: #166534; }
    :host-context([data-theme="light"]) .match-subtitle-red { color: #991b1b; }
    .skill-list {
      display: flex;
      flex-direction: column;
      gap: 0.375rem;
    }
    .skill-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.875rem;
      color: var(--color-text);
    }
    .tag-list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem;
    }
    .tag {
      display: inline-block;
      padding: 0.25rem 0.625rem;
      font-size: 0.8125rem;
      background: var(--color-bg);
      border: 1px solid var(--color-border);
      border-radius: 9999px;
      color: var(--color-text);
    }

    @media (max-width: 640px) {
      .job-title {
        font-size: 1.125rem;
      }
      .match-score {
        padding: 0.5rem 0.75rem;
        min-width: 4rem;
      }
      .match-number {
        font-size: 1.25rem;
      }
    }
    .tailor-actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .tailor-error {
      margin-top: 0.75rem;
      font-size: 0.875rem;
      color: #ef4444;
    }
    .tailor-result {
      margin-top: 1rem;
    }
    .tailor-result-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 0.5rem;
    }
    .cover-letter {
      font-family: inherit;
      font-size: 0.9375rem;
      line-height: 1.7;
      color: var(--color-text);
      white-space: pre-wrap;
      background: var(--color-bg);
      border-radius: 8px;
      padding: 1rem;
      margin: 0;
    }
    .advice-list {
      margin: 0.5rem 0 1rem;
      padding-left: 1.25rem;
      font-size: 0.9375rem;
      line-height: 1.6;
      color: var(--color-text);
    }
    .advice-list li {
      margin-bottom: 0.35rem;
    }
    .rewrite-item {
      background: var(--color-bg);
      border-radius: 8px;
      padding: 0.75rem;
      margin-bottom: 0.5rem;
    }
    .rewrite-original {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      text-decoration: line-through;
      margin-bottom: 0.35rem;
    }
    .rewrite-suggested {
      font-size: 0.9375rem;
      color: var(--color-text);
      line-height: 1.5;
    }
  `],
})
export class JobDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private jobService = inject(JobService);
  private appliedService = inject(AppliedJobsService);
  private savedService = inject(SavedJobsService);
  private completenessService = inject(ProfileCompletenessService);
  private tailorService = inject(TailorService);

  job = signal<Job | null>(null);
  loading = signal(true);
  error = signal('');
  refreshing = signal(false);
  refreshError = signal('');
  refreshNote = signal('');
  applying = signal(false);
  applied = signal(false);
  saving = signal(false);
  saved = signal(false);
  dismissing = signal(false);
  completeness = signal<CompletenessCheck | null>(null);
  showCompleteness = signal(false);
  showAutoApplySheet = signal(false);
  tailorLoading = signal<'cover' | 'resume' | ''>('');
  tailorError = signal('');
  coverLetter = signal('');
  resumeAdvice = signal<ResumeAdvice | null>(null);
  copied = signal(false);

  draftCoverLetter(force = false): void {
    const id = this.job()?.id;
    if (!id) return;
    this.tailorLoading.set('cover');
    this.tailorError.set('');
    this.tailorService.coverLetter(id, force).subscribe({
      next: (res) => {
        this.coverLetter.set(res.coverLetter);
        this.tailorLoading.set('');
      },
      error: (err) => {
        this.tailorError.set(err?.error?.error || err?.error?.message || 'Cover letter generation failed — is your profile complete?');
        this.tailorLoading.set('');
      },
    });
  }

  getResumeAdvice(force = false): void {
    const id = this.job()?.id;
    if (!id) return;
    this.tailorLoading.set('resume');
    this.tailorError.set('');
    this.tailorService.resumeAdvice(id, force).subscribe({
      next: (res) => {
        this.resumeAdvice.set(res);
        this.tailorLoading.set('');
      },
      error: (err) => {
        this.tailorError.set(err?.error?.error || err?.error?.message || 'Resume advice failed — is your profile complete?');
        this.tailorLoading.set('');
      },
    });
  }

  regenerateTailor(): void {
    if (this.coverLetter()) this.draftCoverLetter(true);
    if (this.resumeAdvice()) this.getResumeAdvice(true);
  }

  copyCoverLetter(): void {
    navigator.clipboard.writeText(this.coverLetter()).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    });
  }

  formatSalary(n: number): string {
    return n >= 1000 ? '$' + Math.round(n / 1000) + 'k' : '$' + n;
  }

  refreshDescription(): void {
    const j = this.job();
    if (!j || this.refreshing()) return;
    this.refreshing.set(true);
    this.refreshError.set('');
    this.refreshNote.set('');
    this.jobService.refreshDescription(j.id).subscribe({
      next: (res) => {
        // Update the same job in place — new description + recomputed salary
        this.job.set({
          ...j,
          description: res.description,
          salaryMin: res.salaryMin ?? j.salaryMin,
          salaryMax: res.salaryMax ?? j.salaryMax,
          salarySource: res.salarySource ?? j.salarySource,
        });
        if (res.salaryUpdated && res.salaryMin && res.salaryMax) {
          const tag = res.salarySource === 'ai_estimate' ? ' (AI estimate)' : '';
          this.refreshNote.set(
            `Description refreshed. Salary ${Math.round(res.salaryMin / 1000)}k–$${Math.round(res.salaryMax / 1000)}k${tag}.`
          );
        } else {
          this.refreshNote.set('Description refreshed from source.');
        }
        this.refreshing.set(false);
        setTimeout(() => this.refreshNote.set(''), 6000);
      },
      error: (err) => {
        this.refreshError.set(err?.error?.error || err?.error?.message || 'Could not refresh from the source link.');
        this.refreshing.set(false);
      },
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.error.set('Job not found.');
      this.loading.set(false);
      return;
    }

    this.jobService.getJob(id).subscribe({
      next: (job) => {
        this.job.set(job);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load job details.');
      },
    });

    this.completenessService.checkCompleteness().subscribe((c) => {
      this.completeness.set(c);
    });
  }

  apply(): void {
    const j = this.job();
    if (!j) return;

    // Check completeness before applying
    const c = this.completeness();
    if (c && !c.isComplete) {
      this.showCompleteness.set(true);
      return;
    }

    this.applying.set(true);
    this.appliedService.apply(j.id).subscribe({
      next: () => {
        this.applying.set(false);
        this.applied.set(true);
      },
      error: () => {
        this.applying.set(false);
      },
    });
  }

  toggleSave(): void {
    const j = this.job();
    if (!j) return;
    this.saving.set(true);
    if (this.saved()) {
      this.savedService.remove(j.id).subscribe({
        next: () => { this.saved.set(false); this.saving.set(false); },
        error: () => { this.saving.set(false); },
      });
    } else {
      this.savedService.save(j.id).subscribe({
        next: () => { this.saved.set(true); this.saving.set(false); },
        error: () => { this.saving.set(false); },
      });
    }
  }

  /** Hide this job from the feed (same as the dashboard's Hide), then return
   *  to the feed since the job is now filtered out of it. */
  dismiss(): void {
    const j = this.job();
    if (!j || this.dismissing()) return;
    this.dismissing.set(true);
    this.jobService.hideJob(j.id).subscribe({
      next: () => { this.router.navigate(['/dashboard']); },
      error: () => { this.dismissing.set(false); },
    });
  }

  stripHtml(html: string | null | undefined): string {
    if (!html) return '';
    return html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  /** Collectors store descriptions as entity-encoded HTML (&lt;h2&gt;...).
   *  Decode entities and render the real structure; Angular's [innerHTML]
   *  sanitizer strips scripts/event handlers. Plain-text descriptions get
   *  paragraph breaks inserted before common section headers. */
  formattedDescription = computed(() => {
    const raw = this.job()?.description ?? '';
    if (!raw) return '';
    // Decode entities (textarea trick — parses entities, never executes)
    let s = raw;
    for (let i = 0; i < 3 && /&(lt|gt|amp|quot|#\d+|[a-z]+);/i.test(s); i++) {
      const ta = document.createElement('textarea');
      ta.innerHTML = s;
      if (ta.value === s) break;
      s = ta.value;
    }
    const looksHtml = /<(p|ul|ol|li|h[1-6]|div|br|strong|em)\b/i.test(s);
    if (looksHtml) return s;
    // Plain flat text: escape, then break before recognizable section headers
    const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const headers = [
      'About the role', 'About the team', 'About us', 'Responsibilities',
      'What you’ll do', "What you'll do", 'Qualifications',
      'Requirements', 'Preferred qualifications', 'Basic qualifications',
      'Minimum qualifications', 'Benefits', 'What we offer', 'Compensation',
      'Annual Salary', 'Equal Opportunity', 'You may be a good fit if',
    ];
    let out = esc;
    for (const h of headers) {
      out = out.split(h).join(`<br><br><strong>${h}</strong>`);
    }
    return out.replace(/\n/g, '<br>');
  });

  scoreClass(score: number): string {
    if (score >= 80) return 'match-green';
    if (score >= 60) return 'match-yellow';
    return 'match-gray';
  }

  onTaskStarted(taskId: string): void {
    this.showAutoApplySheet.set(false);
    this.router.navigate(['/automation'], {
      queryParams: { taskId, url: this.job()?.url || '' },
    });
  }
}
