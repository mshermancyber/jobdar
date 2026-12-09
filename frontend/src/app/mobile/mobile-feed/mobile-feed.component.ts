import {
  Component,
  inject,
  signal,
  OnInit,
  HostListener,
  ElementRef,
  ViewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIf, NgFor, NgClass, DatePipe } from '@angular/common';
import { JobService, Job } from '../../services/job.service';
import { AppliedJobsService } from '../../services/applied.service';

@Component({
  selector: 'app-mobile-feed',
  standalone: true,
  imports: [RouterLink, NgIf, NgFor, NgClass, DatePipe],
  templateUrl: './mobile-feed.component.html',
  styleUrl: './mobile-feed.component.scss',
})
export class MobileFeedComponent implements OnInit {
  private jobService = inject(JobService);
  private appliedService = inject(AppliedJobsService);
  private el = inject(ElementRef);

  @ViewChild('scrollContainer', { static: true }) scrollContainer!: ElementRef<HTMLElement>;

  // Data state
  jobs = signal<Job[]>([]);
  loading = signal(true);
  error = signal('');
  page = signal(1);
  totalPages = signal(1);
  private readonly limit = 20;

  // Swipe state
  swipingJobId = signal<string | null>(null);
  swipeOffset = signal(0);
  swipeDirection = signal<'left' | 'right' | null>(null);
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

  // Toast
  toastMessage = signal('');
  toastVisible = signal(false);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Removed job IDs (for animation cleanup)
  private animatingOut = new Set<string>();

  ngOnInit(): void {
    this.fetchJobs();
  }

  fetchJobs(): void {
    this.loading.set(true);
    this.error.set('');

    this.jobService.getJobs({ page: this.page(), limit: this.limit, sort: 'match_score' }).subscribe({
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

  // ── Touch Handlers ──────────────────────────────────────────

  @HostListener('touchstart', ['$event'])
  onTouchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    this.touchStartX = touch.clientX;
    this.touchStartY = touch.clientY;
    this.touchMoved = false;

    // Determine if we're pulling (at top of scroll) or swiping a card
    const container = this.scrollContainer?.nativeElement;
    const scrollTop = container ? container.scrollTop : 0;

    if (scrollTop <= 0) {
      this.isPulling = true;
    }

    // Find the card being swiped
    const target = event.target as HTMLElement;
    const card = target.closest('[data-job-id]') as HTMLElement | null;
    if (card) {
      this.currentSwipeCardId = card.getAttribute('data-job-id');
    } else {
      this.currentSwipeCardId = null;
    }

    this.swipingJobId.set(null);
    this.swipeOffset.set(0);
    this.swipeDirection.set(null);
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
        // Dampen the pull (divide by 2 for resistance)
        const damped = Math.min(deltaY / 2, 120);
        this.pullDelta.set(damped);
        this.swipingJobId.set(null);
        return;
      }
    }

    // Swipe (horizontal movement)
    if (this.currentSwipeCardId && Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 10) {
      this.isPulling = false;
      this.pullDelta.set(0);
      this.swipingJobId.set(this.currentSwipeCardId);
      this.swipeOffset.set(deltaX);
      this.swipeDirection.set(deltaX < 0 ? 'left' : 'right');
      // Prevent vertical scroll while swiping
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

    // Reset pull
    this.isPulling = false;
    this.pullDelta.set(0);

    // Swipe commit
    const offset = this.swipeOffset();
    const jobId = this.swipingJobId();
    const threshold = 80;

    if (jobId && Math.abs(offset) >= threshold) {
      this.swipeCommitted.set(true);
      if (offset < 0) {
        // Swipe left — hide
        this.swipeDirection.set('left');
        this.commitSwipeHide(jobId);
      } else {
        // Swipe right — apply
        this.swipeDirection.set('right');
        this.commitSwipeApply(jobId);
      }
    } else {
      // Spring back
      this.resetSwipe();
    }
  }

  // ── Swipe Actions ───────────────────────────────────────────

  private commitSwipeHide(jobId: string): void {
    if (this.animatingOut.has(jobId)) return;
    this.animatingOut.add(jobId);

    // Animate card off-screen to the left with fade
    this.swipeOffset.set(-window.innerWidth);

    setTimeout(() => {
      this.jobService.hideJob(jobId).subscribe({
        next: () => {
          this.jobs.update((list) => list.filter((j) => j.id !== jobId));
          this.animatingOut.delete(jobId);
          this.resetSwipe();
        },
        error: () => {
          this.animatingOut.delete(jobId);
          this.resetSwipe();
          this.showToast('Failed to hide job');
        },
      });
    }, 300);
  }

  private commitSwipeApply(jobId: string): void {
    if (this.animatingOut.has(jobId)) return;
    this.animatingOut.add(jobId);

    // Animate card off-screen to the right
    this.swipeOffset.set(window.innerWidth);

    setTimeout(() => {
      this.appliedService.apply(jobId).subscribe({
        next: () => {
          this.jobs.update((list) => list.filter((j) => j.id !== jobId));
          this.animatingOut.delete(jobId);
          this.resetSwipe();
          this.showToast('Applied! 🎉');
        },
        error: () => {
          this.animatingOut.delete(jobId);
          this.resetSwipe();
          this.showToast('Failed to apply');
        },
      });
    }, 300);
  }

  private resetSwipe(): void {
    this.swipingJobId.set(null);
    this.swipeOffset.set(0);
    this.swipeDirection.set(null);
    this.swipeCommitted.set(false);
    this.currentSwipeCardId = null;
  }

  // ── Pull-to-Refresh ─────────────────────────────────────────

  private triggerRefresh(): void {
    this.refreshing.set(true);

    this.jobService.getJobs({ page: 1, limit: this.limit, sort: 'match_score' }).subscribe({
      next: (res) => {
        this.jobs.set(res.jobs);
        this.page.set(1);
        this.totalPages.set(res.totalPages);
        this.refreshing.set(false);
      },
      error: (err) => {
        this.refreshing.set(false);
        this.showToast(err?.error?.message || 'Refresh failed');
      },
    });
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

  // ── Helpers ─────────────────────────────────────────────────

  scoreClass(score: number): string {
    if (score >= 80) return 'match-green';
    if (score >= 50) return 'match-yellow';
    return 'match-gray';
  }

  formatSalary(job: Job): string | null {
    // Salary fields are not on the current Job interface, but check for any salary-related data
    const j = job as Job & { salaryMin?: number; salaryMax?: number };
    if (j.salaryMin && j.salaryMax) {
      return `$${j.salaryMin.toLocaleString()} – $${j.salaryMax.toLocaleString()}`;
    }
    if (j.salaryMin) {
      return `From $${j.salaryMin.toLocaleString()}`;
    }
    if (j.salaryMax) {
      return `Up to $${j.salaryMax.toLocaleString()}`;
    }
    return null;
  }

  isCardSwiping(jobId: string): boolean {
    return this.swipingJobId() === jobId;
  }

  getSwipeTransform(jobId: string): string {
    if (this.isCardSwiping(jobId)) {
      return `translateX(${this.swipeOffset()}px)`;
    }
    return 'translateX(0)';
  }

  getSwipeOpacity(jobId: string): number {
    if (this.isCardSwiping(jobId) && this.swipeCommitted()) {
      return 0;
    }
    if (this.isCardSwiping(jobId)) {
      const absOffset = Math.abs(this.swipeOffset());
      return Math.max(0, 1 - absOffset / (window.innerWidth * 0.6));
    }
    return 1;
  }
}
