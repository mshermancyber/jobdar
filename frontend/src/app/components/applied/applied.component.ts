import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { AppliedJobsService, AppliedJob, JobStatus, InterviewDate } from '../../services/applied.service';
import { InterviewCalendarComponent } from '../interview-calendar/interview-calendar.component';
import { environment } from '../../../environments/environment';

const STATUS_OPTIONS: { value: JobStatus; label: string }[] = [
  { value: 'applied', label: 'Applied' },
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
];

const STATUS_PRIORITY: Record<string, number> = {
  offer: 0,
  interviewing: 1,
  applied: 2,
  rejected: 3,
};

/** Hours available in the time picker (7AM-5PM, 30-min increments) */
const TIME_OPTIONS: string[] = [];
for (let h = 7; h <= 17; h++) {
  TIME_OPTIONS.push(`${String(h).padStart(2, '0')}:00`);
  TIME_OPTIONS.push(`${String(h).padStart(2, '0')}:30`);
}

interface EditingField {
  jobId: string;
  field: string;
}

export interface AppliedStats {
  total: number;
  responded: number;
  responseRate: number;
  activePipeline: number;
  interviewing: number;
  offers: number;
  rejected: number;
  medianDaysToResponse: number | null;
  weekly: { week_start: string; applications: number }[];
  byCompany: { company: string; applied: number; responses: number; interviews: number; offers: number }[];
  bySource: { source: string; applied: number; responses: number; interviews: number }[];
}

@Component({
  selector: 'app-applied',
  standalone: true,
  imports: [DatePipe, RouterLink, FormsModule, InterviewCalendarComponent],
  templateUrl: './applied.component.html',
  styleUrls: ['./applied.component.scss'],
})
export class AppliedComponent implements OnInit {
  private appliedService = inject(AppliedJobsService);
  private http = inject(HttpClient);

  jobs = signal<AppliedJob[]>([]);
  searchQuery = signal('');
  statusFilter = signal<string | null>(null); // null = all; 'followup' = needs follow-up
  statusCounts = computed(() => {
    const counts: Record<string, number> = { applied: 0, interviewing: 0, offer: 0, rejected: 0 };
    for (const j of this.jobs()) {
      counts[j.status] = (counts[j.status] ?? 0) + 1;
    }
    return counts;
  });
  followUpCount = computed(() => this.jobs().filter(j => this.needsFollowUp(j)).length);

  // Stats panel
  statsOpen = signal(false);
  stats = signal<AppliedStats | null>(null);
  statsLoading = signal(false);
  maxWeekly = computed(() => {
    const w = this.stats()?.weekly ?? [];
    return Math.max(1, ...w.map(x => x.applications));
  });

  toggleStats(): void {
    this.statsOpen.update(v => !v);
    if (this.statsOpen() && !this.stats()) {
      this.statsLoading.set(true);
      this.http.get<AppliedStats>(`${environment.apiUrl}/applied/stats`).subscribe({
        next: s => { this.stats.set(s); this.statsLoading.set(false); },
        error: () => this.statsLoading.set(false),
      });
    }
  }

  rate(responses: number, applied: number): string {
    return applied > 0 ? Math.round((responses / applied) * 100) + '%' : '—';
  }
  filteredJobs = computed(() => {
    const q = this.searchQuery().toLowerCase().trim();
    const status = this.statusFilter();
    let list = this.jobs();
    if (status === 'followup') {
      list = list.filter(j => this.needsFollowUp(j));
    } else if (status) {
      list = list.filter(j => j.status === status);
    }
    if (q) {
      list = list.filter(j =>
        j.jobTitle.toLowerCase().includes(q) ||
        j.company.toLowerCase().includes(q) ||
        (j.notes && j.notes.toLowerCase().includes(q))
      );
    }
    return list.sort((a, b) => {
      const pa = STATUS_PRIORITY[a.status] ?? 9;
      const pb = STATUS_PRIORITY[b.status] ?? 9;
      if (pa !== pb) return pa - pb;
      return new Date(b.updatedDate).getTime() - new Date(a.updatedDate).getTime();
    });
  });

  toggleStatusFilter(status: string): void {
    this.statusFilter.update(current => (current === status ? null : status));
  }

  /** An active application with no contact in the last 7 days needs a follow-up. */
  needsFollowUp(job: AppliedJob): boolean {
    if (job.status !== 'applied' && job.status !== 'interviewing') return false;
    const last = job.lastCommunicationDate || job.appliedDate;
    if (!last) return false;
    const ageDays = (Date.now() - new Date(last).getTime()) / 86400000;
    return ageDays > 7;
  }

  /** Days since last communication (or application), for the follow-up badge. */
  daysSinceContact(job: AppliedJob): number {
    const last = job.lastCommunicationDate || job.appliedDate;
    if (!last) return 0;
    return Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
  }
  loading = signal(true);
  error = signal('');
  statusOptions = STATUS_OPTIONS;
  editingField = signal<EditingField | null>(null);
  expandedJob = signal<string | null>(null);
  editJobId = signal<string | null>(null);
  savingEdit = signal(false);
  showAddInterview = signal(false);
  addInterviewJobId = signal('');
  savingInterview = signal(false);
  newInterview = signal<InterviewDate>({ date: '', type: 'phone', startTime: '', endTime: '', notes: '' });
  timeOptions = TIME_OPTIONS;

  // Rejection detection
  rejectionJobId = signal('');
  rejectionEmailSubject = signal('');
  rejectionEmailBody = signal('');
  checkingRejection = signal(false);
  rejectionResult = signal<{ rejected: boolean; matchedPatterns: Array<{ pattern: string; category: string }> } | null>(null);
  checkingClosed = signal(false);
  closedResult = signal<{ closed: boolean; reason: string | null; suggestion: string | null } | null>(null);

  ngOnInit(): void {
    this.fetchJobs();
  }

  fetchJobs(): void {
    this.loading.set(true);
    this.error.set('');

    this.appliedService.list().subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load applied jobs.');
      },
    });
  }

  updateField(jobId: string, field: string, value: string): void {
    const request: Record<string, string> = {};
    request[field] = value;
    this.appliedService.updateStatus(jobId, request).subscribe({
      next: (updated) => {
        this.jobs.update((list) =>
          list.map((j) =>
            j.jobId === jobId ? { ...j, [field]: value, updatedDate: updated.updatedDate } : j,
          ),
        );
      },
    });
  }

  startEdit(jobId: string, field: string, currentValue: string | null): void {
    this.editingField.set({ jobId, field });
    setTimeout(() => {
      const inputs = document.querySelectorAll('.inline-input');
      const last = inputs[inputs.length - 1] as HTMLInputElement;
      if (last) last.focus();
    }, 0);
  }

  saveEdit(jobId: string, field: string, value: string): void {
    this.editingField.set(null);
    if (value !== undefined && value !== null) {
      const request: Record<string, unknown> = {};

      if (field === 'lastCommunicationDate') {
        request[field] = value || '';
      } else if (field === 'interviewCount') {
        request[field] = parseInt(value, 10) || 0;
      } else {
        request[field] = value;
      }

      this.appliedService.updateStatus(jobId, request).subscribe({
        next: (updated) => {
          this.jobs.update((list) =>
            list.map((j) =>
              j.jobId === jobId
                ? {
                    ...j,
                    [field]: field === 'lastCommunicationDate'
                      ? (value || null)
                      : field === 'interviewCount'
                        ? (parseInt(value, 10) || 0)
                        : value,
                    updatedDate: updated.updatedDate,
                  }
                : j,
            ),
          );
        },
      });
    }
  }

  cancelEdit(): void {
    this.editingField.set(null);
  }

  toggleInterviews(jobId: string): void {
    this.expandedJob.update((current) => (current === jobId ? null : jobId));
  }

  openAddInterview(jobId: string): void {
    const job = this.jobs().find((j) => j.jobId === jobId);
    this.addInterviewJobId.set(jobId);
    this.newInterview.set({ date: '', type: 'phone', startTime: '', endTime: '', company: job?.company || '', notes: '' });
    this.showAddInterview.set(true);
  }

  updateNewInterviewField(field: string, value: string): void {
    this.newInterview.update((current) => ({ ...current, [field]: value }));
  }

  closeAddInterview(): void {
    this.showAddInterview.set(false);
    this.addInterviewJobId.set('');
  }

  addInterview(): void {
    const interview = this.newInterview();
    if (!interview.date) return;

    const jobId = this.addInterviewJobId();
    const job = this.jobs().find((j) => j.jobId === jobId);
    if (!job) return;

    const newEntry: InterviewDate = {
      date: interview.date,
      startTime: interview.startTime || undefined,
      endTime: interview.endTime || undefined,
      company: interview.company || job.company,
      notes: interview.notes || '',
    };

    const updatedDates = [...(job.interviewDates || []), newEntry];
    const updatedCount = updatedDates.length;

    this.savingInterview.set(true);

    this.appliedService.updateStatus(jobId, {
      interviewDates: updatedDates,
      interviewCount: updatedCount,
    }).subscribe({
      next: (updated) => {
        this.jobs.update((list) =>
          list.map((j) =>
            j.jobId === jobId
              ? {
                  ...j,
                  interviewDates: updatedDates,
                  interviewCount: updatedCount,
                  updatedDate: updated.updatedDate,
                }
              : j,
          ),
        );
        this.savingInterview.set(false);
        this.closeAddInterview();
      },
      error: () => {
        this.savingInterview.set(false);
      },
    });
  }

  removeInterview(jobId: string, index: number): void {
    const job = this.jobs().find(j => j.jobId === jobId);
    if (!job || !job.interviewDates) return;
    const updatedDates = job.interviewDates.filter((_, i) => i !== index);
    this.appliedService.updateStatus(jobId, {
      interviewDates: updatedDates,
      interviewCount: updatedDates.length,
    }).subscribe({
      next: (updated) => {
        this.jobs.update(list =>
          list.map(j =>
            j.jobId === jobId
              ? { ...j, interviewDates: updatedDates, interviewCount: updatedDates.length, updatedDate: updated.updatedDate }
              : j
          )
        );
      },
    });
  }

  removeJob(jobId: string): void {
    this.appliedService.remove(jobId).subscribe({
      next: () => {
        this.jobs.update((list) => list.filter((j) => j.jobId !== jobId));
      },
    });
  }

  editJob(): AppliedJob | null {
    const id = this.editJobId();
    if (!id) return null;
    return this.jobs().find((j) => j.jobId === id) || null;
  }

  openEditJob(jobId: string): void {
    this.editJobId.set(jobId);
  }

  closeEditJob(): void {
    this.editJobId.set(null);
  }

  saveAllFields(formEl: HTMLElement, jobId: string): void {
    const inputs = formEl.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input[name], select[name], textarea[name]'
    );
    const request: Record<string, unknown> = {};
    inputs.forEach((el) => {
      const name = el.getAttribute('name');
      if (!name) return;
      let val: unknown = el.value;
      if (name === 'lastCommunicationDate' && el.value) {
        val = this.toISO(el.value);
      }
      request[name] = val;
    });

    this.savingEdit.set(true);
    this.appliedService.updateStatus(jobId, request).subscribe({
      next: (updated) => {
        this.jobs.update((list) =>
          list.map((j) => (j.jobId === jobId ? updated : j)),
        );
        this.savingEdit.set(false);
        this.closeEditJob();
      },
      error: () => {
        this.savingEdit.set(false);
      },
    });
  }

  onCalendarDateSelected(dateStr: string): void {
    // Calendar date click - highlight in the daily schedule
  }

  getJobTitle(jobId: string): string {
    const job = this.jobs().find((j) => j.jobId === jobId);
    return job ? job.jobTitle : '';
  }

  nextInterview(job: AppliedJob): InterviewDate | null {
    if (!job.interviewDates || job.interviewDates.length === 0) return null;
    const now = new Date();
    const upcoming = job.interviewDates
      .filter((iv) => new Date(iv.date) >= now)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    return upcoming.length > 0 ? upcoming[0] : null;
  }

  toDateInputValue(dateStr: string | null): string {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      return d.toISOString().split('T')[0];
    } catch {
      return '';
    }
  }

  toISO(dateValue: string): string {
    if (!dateValue) return '';
    try {
      return new Date(dateValue + 'T00:00:00').toISOString();
    } catch {
      return '';
    }
  }

  /** Format time string to 12-hour for display */
  formatTimeDisplay(time: string | null | undefined): string {
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return time;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  /** Format interview time for display */
  formatInterviewTime(iv: InterviewDate): string {
    return this.formatTimeDisplay(iv.startTime);
  }

  /** Get interview notes for display, deriving from type if needed */
  getInterviewNotes(iv: InterviewDate): string | null {
    if (iv.notes) return iv.notes;
    if (iv.type) return iv.type;
    return null;
  }

  openRejectionCheck(jobId: string): void {
    this.rejectionJobId.set(jobId);
    this.rejectionEmailSubject.set('');
    this.rejectionEmailBody.set('');
    this.rejectionResult.set(null);
  }

  closeRejectionCheck(): void {
    this.rejectionJobId.set('');
    this.rejectionResult.set(null);
  }

  checkRejection(): void {
    const jobId = this.rejectionJobId();
    if (!jobId) return;
    const subject = this.rejectionEmailSubject();
    const body = this.rejectionEmailBody();
    if (!subject && !body) return;

    this.checkingRejection.set(true);
    this.http.post<{ rejected: boolean; matchedPatterns: Array<{ id: number; pattern: string; category: string }>; suggestion: string | null }>(
      `${environment.apiUrl}/rejection/check/${jobId}`,
      { emailSubject: subject, emailBody: body }
    ).subscribe({
      next: (result) => {
        this.rejectionResult.set({
          rejected: result.rejected,
          matchedPatterns: result.matchedPatterns,
        });
        this.checkingRejection.set(false);
        if (result.rejected) {
          // Refresh the job list to pick up the auto-updated status
          this.fetchJobs();
        }
      },
      error: (err) => {
        this.rejectionResult.set({ rejected: false, matchedPatterns: [] });
        this.checkingRejection.set(false);
        console.error('Rejection check failed:', err);
      },
    });
  }

  checkIfClosed(jobId: string): void {
    this.checkingClosed.set(true);
    this.closedResult.set(null);
    this.http.post<{ closed: boolean; reason: string | null; suggestion: string | null }>(
      `${environment.apiUrl}/rejection/check-closed/${jobId}`,
      {}
    ).subscribe({
      next: (result) => {
        this.closedResult.set(result);
        this.checkingClosed.set(false);
        if (result.closed) {
          this.fetchJobs();
        }
      },
      error: (err) => {
        this.closedResult.set({ closed: false, reason: 'Check failed', suggestion: null });
        this.checkingClosed.set(false);
        console.error('Closed check failed:', err);
      },
    });
  }

  matchedPatternsText(): string {
    const result = this.rejectionResult();
    if (!result) return '';
    return result.matchedPatterns.map(p => p.pattern).join(', ');
  }

  statusBadgeClass(status: string): string {
    switch (status) {
      case 'offer':
        return 'badge-green';
      case 'interviewing':
        return 'badge-blue';
      case 'rejected':
        return 'badge-red';
      default:
        return 'badge-gray';
    }
  }
}
