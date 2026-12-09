import {
  Component,
  inject,
  signal,
  OnInit,
  HostListener,
  ElementRef,
  ViewChild,
} from '@angular/core';
import { NgIf, NgFor, NgClass, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AppliedJobsService, AppliedJob } from '../../services/applied.service';

const STATUS_COLORS: Record<string, string> = {
  applied: '#3498db',
  screening: '#9b59b6',
  interviewing: '#f39c12',
  interview: '#f39c12',
  offer: '#2ecc71',
  rejected: '#e74c3c',
  accepted: '#f1c40f',
};

const STATUS_LABELS: Record<string, string> = {
  applied: 'Applied',
  screening: 'Screening',
  interviewing: 'Interviewing',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  accepted: 'Accepted',
};

const STATUS_OPTIONS = [
  { value: 'applied', label: 'Applied' },
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
];

interface EditForm {
  status: string;
  notes: string;
  recruiterName: string;
  hiringManagerName: string;
}

@Component({
  selector: 'app-mobile-applied',
  standalone: true,
  imports: [NgIf, NgFor, NgClass, DatePipe, FormsModule],
  templateUrl: './mobile-applied.component.html',
  styleUrl: './mobile-applied.component.scss',
})
export class MobileAppliedComponent implements OnInit {
  private appliedService = inject(AppliedJobsService);
  private el = inject(ElementRef);

  @ViewChild('scrollContainer', { static: true }) scrollContainer!: ElementRef<HTMLElement>;

  // Data state
  jobs = signal<AppliedJob[]>([]);
  loading = signal(true);
  error = signal('');

  // Expanded card for inline edit
  expandedJobId = signal<string | null>(null);
  saving = signal(false);
  editForm: EditForm = { status: '', notes: '', recruiterName: '', hiringManagerName: '' };

  // Swipe state
  swipingJobId = signal<string | null>(null);
  swipeOffset = signal(0);
  swipeCommitted = signal(false);

  // Pull-to-refresh state
  pullDelta = signal(0);
  refreshing = signal(false);
  private isPulling = false;

  // Touch tracking
  private touchStartX = 0;
  private touchStartY = 0;
  private currentSwipeCardId: string | null = null;
  private touchMoved = false;

  // Delete confirmation
  deleteConfirmJobId = signal<string | null>(null);

  // Toast
  toastMessage = signal('');
  toastVisible = signal(false);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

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

  // ── Touch Handlers ──────────────────────────────────────────

  @HostListener('touchstart', ['$event'])
  onTouchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    this.touchStartX = touch.clientX;
    this.touchStartY = touch.clientY;
    this.touchMoved = false;

    const container = this.scrollContainer?.nativeElement;
    const scrollTop = container ? container.scrollTop : 0;

    if (scrollTop <= 0) {
      this.isPulling = true;
    }

    const target = event.target as HTMLElement;
    const card = target.closest('[data-job-id]') as HTMLElement | null;
    if (card) {
      this.currentSwipeCardId = card.getAttribute('data-job-id');
    } else {
      this.currentSwipeCardId = null;
    }

    this.swipingJobId.set(null);
    this.swipeOffset.set(0);
    this.swipeCommitted.set(false);
    this.pullDelta.set(0);
  }

  @HostListener('touchmove', ['$event'])
  onTouchMove(event: TouchEvent): void {
    if (this.swipeCommitted()) return;

    const touch = event.touches[0];
    const deltaX = touch.clientX - this.touchStartX;
    const deltaY = touch.clientY - this.touchStartY;

    this.touchMoved = true;

    // Pull-to-refresh
    if (this.isPulling && deltaY > 0 && Math.abs(deltaX) < Math.abs(deltaY)) {
      const container = this.scrollContainer?.nativeElement;
      if (container && container.scrollTop <= 0) {
        const damped = Math.min(deltaY / 2, 120);
        this.pullDelta.set(damped);
        this.swipingJobId.set(null);
        return;
      }
    }

    // Swipe (only left swipe for delete)
    if (this.currentSwipeCardId && Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 10 && deltaX < 0) {
      this.isPulling = false;
      this.pullDelta.set(0);
      this.swipingJobId.set(this.currentSwipeCardId);
      // Clamp swipe offset to max 120px left
      this.swipeOffset.set(Math.max(deltaX, -120));
      event.preventDefault();
    }
  }

  @HostListener('touchend', ['$event'])
  onTouchEnd(event: TouchEvent): void {
    // Pull-to-refresh commit
    if (this.pullDelta() >= 60 && !this.refreshing()) {
      this.triggerRefresh();
      this.isPulling = false;
      this.pullDelta.set(0);
      return;
    }

    this.isPulling = false;
    this.pullDelta.set(0);

    // Swipe commit
    const offset = this.swipeOffset();
    const jobId = this.swipingJobId();
    const threshold = -80;

    if (jobId && offset <= threshold) {
      // Show delete confirmation
      this.deleteConfirmJobId.set(jobId);
      this.resetSwipe();
    } else {
      this.resetSwipe();
    }
  }

  private resetSwipe(): void {
    this.swipingJobId.set(null);
    this.swipeOffset.set(0);
    this.swipeCommitted.set(false);
    this.currentSwipeCardId = null;
  }

  // ── Pull-to-Refresh ─────────────────────────────────────────

  private triggerRefresh(): void {
    this.refreshing.set(true);

    this.appliedService.list().subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        this.refreshing.set(false);
        this.showToast('Refreshed');
      },
      error: (err) => {
        this.refreshing.set(false);
        this.showToast(err?.error?.message || 'Refresh failed');
      },
    });
  }

  // ── Card Actions ────────────────────────────────────────────

  toggleExpand(job: AppliedJob): void {
    if (this.deleteConfirmJobId()) return;

    const current = this.expandedJobId();
    if (current === job.jobId) {
      this.expandedJobId.set(null);
    } else {
      this.expandedJobId.set(job.jobId);
      this.editForm = {
        status: job.status,
        notes: job.notes || '',
        recruiterName: job.recruiterName || '',
        hiringManagerName: job.hiringManagerName || '',
      };
      this.deleteConfirmJobId.set(null);
    }
  }

  isExpanded(jobId: string): boolean {
    return this.expandedJobId() === jobId;
  }

  saveEdit(job: AppliedJob): void {
    this.saving.set(true);

    this.appliedService.updateStatus(job.jobId, {
      status: this.editForm.status,
      notes: this.editForm.notes,
      recruiterName: this.editForm.recruiterName || null,
      hiringManagerName: this.editForm.hiringManagerName || null,
    }).subscribe({
      next: (updated) => {
        this.jobs.update((list) =>
          list.map((j) => (j.jobId === job.jobId ? updated : j)),
        );
        this.saving.set(false);
        this.expandedJobId.set(null);
        this.showToast('Saved!');
      },
      error: (err) => {
        this.saving.set(false);
        this.showToast(err?.error?.message || 'Failed to save');
      },
    });
  }

  confirmDelete(jobId: string): void {
    this.deleteConfirmJobId.set(jobId);
  }

  cancelDelete(): void {
    this.deleteConfirmJobId.set(null);
  }

  executeDelete(jobId: string): void {
    this.appliedService.remove(jobId).subscribe({
      next: () => {
        this.jobs.update((list) => list.filter((j) => j.jobId !== jobId));
        this.deleteConfirmJobId.set(null);
        this.expandedJobId.set(null);
        this.showToast('Deleted');
      },
      error: (err) => {
        this.deleteConfirmJobId.set(null);
        this.showToast(err?.error?.message || 'Failed to delete');
      },
    });
  }

  // ── Status Helpers ──────────────────────────────────────────

  statusColor(status: string): string {
    return STATUS_COLORS[status] || '#94a3b8';
  }

  statusLabel(status: string): string {
    return STATUS_LABELS[status] || status;
  }

  // ── Swipe Rendering Helpers ─────────────────────────────────

  isCardSwiping(jobId: string): boolean {
    return this.swipingJobId() === jobId;
  }

  getSwipeTransform(jobId: string): string {
    if (this.isCardSwiping(jobId)) {
      return `translateX(${this.swipeOffset()}px)`;
    }
    return 'translateX(0)';
  }

  // ── Toast ───────────────────────────────────────────────────

  private showToast(message: string): void {
    this.toastMessage.set(message);
    this.toastVisible.set(true);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastVisible.set(false);
    }, 2500);
  }

  // ── Format date ─────────────────────────────────────────────

  formatDate(dateStr: string | null): string {
    if (!dateStr) return '';
    try {
      return new Date(dateStr).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  }
}
