import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { JobService, Job } from '../../services/job.service';
import { AppliedJobsService } from '../../services/applied.service';

@Component({
  selector: 'app-mobile-detail',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './mobile-detail.component.html',
  styleUrls: ['./mobile-detail.component.scss'],
})
export class MobileDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private jobService = inject(JobService);
  private appliedService = inject(AppliedJobsService);

  job = signal<Job | null>(null);
  loading = signal(true);
  error = signal('');
  applying = signal(false);
  applied = signal(false);
  hiding = signal(false);
  slideIn = signal(false);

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
        // Trigger slide-in after a short delay for the animation to work
        requestAnimationFrame(() => {
          this.slideIn.set(true);
        });
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load job details.');
      },
    });
  }

  apply(): void {
    const j = this.job();
    if (!j) return;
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

  hide(): void {
    const j = this.job();
    if (!j) return;
    this.hiding.set(true);
    this.jobService.hideJob(j.id).subscribe({
      next: () => {
        this.hiding.set(false);
        this.router.navigate(['/mobile/feed']);
      },
      error: () => {
        this.hiding.set(false);
      },
    });
  }

  goBack(): void {
    this.router.navigate(['/mobile/feed']);
  }

  scoreClass(score: number): string {
    if (score >= 80) return 'match-green';
    if (score >= 60) return 'match-yellow';
    return 'match-gray';
  }

  /** Same decode-and-render approach as the desktop job-detail component. */
  formattedDescription = computed(() => {
    const raw = this.job()?.description ?? '';
    if (!raw) return '';
    let s = raw;
    for (let i = 0; i < 3 && /&(lt|gt|amp|quot|#\d+|[a-z]+);/i.test(s); i++) {
      const ta = document.createElement('textarea');
      ta.innerHTML = s;
      if (ta.value === s) break;
      s = ta.value;
    }
    const looksHtml = /<(p|ul|ol|li|h[1-6]|div|br|strong|em)\b/i.test(s);
    if (looksHtml) return s;
    const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return esc.replace(/\n/g, '<br>');
  });

  stripHtml(html: string | null | undefined): string {
    if (!html) return '';
    return html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
}
