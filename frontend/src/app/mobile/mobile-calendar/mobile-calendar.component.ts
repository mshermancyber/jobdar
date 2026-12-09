import { Component, inject, signal, OnInit, computed } from '@angular/core';
import { NgIf, NgFor, NgClass, DatePipe } from '@angular/common';
import { AppliedJobsService, AppliedJob } from '../../services/applied.service';

interface MobileInterview {
  jobTitle: string;
  company: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  type: string;
  notes: string;
}

interface CalendarDay {
  date: number;
  month: number;
  year: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  fullDate: string;
  interviews: MobileInterview[];
}

interface CalendarWeek {
  days: CalendarDay[];
}

@Component({
  selector: 'app-mobile-calendar',
  standalone: true,
  imports: [NgIf, NgFor, NgClass, DatePipe],
  templateUrl: './mobile-calendar.component.html',
  styleUrl: './mobile-calendar.component.scss',
})
export class MobileCalendarComponent implements OnInit {
  private appliedService = inject(AppliedJobsService);

  jobs = signal<AppliedJob[]>([]);
  loading = signal(true);
  error = signal('');

  // Calendar state
  currentMonth = signal(new Date().getMonth());
  currentYear = signal(new Date().getFullYear());
  selectedDate = signal<string | null>(null);

  // Today for highlighting
  today = new Date();
  todayStr = this.dateToStr(this.today);

  // Month names
  monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  // Day names (Sun-Sat)
  dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Compute weeks for the current month
  weeks = computed<CalendarWeek[]>(() => {
    const month = this.currentMonth();
    const year = this.currentYear();
    return this.buildCalendarWeeks(year, month);
  });

  // Selected date's interviews
  selectedInterviews = computed<MobileInterview[]>(() => {
    const date = this.selectedDate();
    if (!date) return [];

    const result: MobileInterview[] = [];
    for (const job of this.jobs()) {
      if (!job.interviewDates) continue;
      for (const iv of job.interviewDates) {
        const ivDateStr = this.extractDate(iv.date);
        if (ivDateStr === date) {
          result.push({
            jobTitle: job.jobTitle,
            company: job.company,
            date: iv.date,
            startTime: iv.startTime || null,
            endTime: iv.endTime || null,
            type: iv.notes || '',
            notes: iv.notes || '',
          });
        }
      }
    }
    return result;
  });

  // Month title
  monthTitle = computed(() => {
    return `${this.monthNames[this.currentMonth()]} ${this.currentYear()}`;
  });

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
        // Auto-select today if it has interviews
        const todayInterviews = this.getInterviewsForDate(this.todayStr, jobs);
        if (todayInterviews.length > 0) {
          this.selectedDate.set(this.todayStr);
        }
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.message || 'Failed to load interviews.');
      },
    });
  }

  // ── Calendar Navigation ────────────────────────────────────

  previousMonth(): void {
    const month = this.currentMonth();
    const year = this.currentYear();

    if (month === 0) {
      this.currentMonth.set(11);
      this.currentYear.set(year - 1);
    } else {
      this.currentMonth.set(month - 1);
    }
  }

  nextMonth(): void {
    const month = this.currentMonth();
    const year = this.currentYear();

    if (month === 11) {
      this.currentMonth.set(0);
      this.currentYear.set(year + 1);
    } else {
      this.currentMonth.set(month + 1);
    }
  }

  // ── Date Selection ─────────────────────────────────────────

  selectDate(dateStr: string): void {
    if (dateStr === this.selectedDate()) {
      this.selectedDate.set(null);
    } else {
      this.selectedDate.set(dateStr);
    }
  }

  isSelected(dateStr: string): boolean {
    return this.selectedDate() === dateStr;
  }

  // ── Calendar Building ──────────────────────────────────────

  private buildCalendarWeeks(year: number, month: number): CalendarWeek[] {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();

    // 0 = Sunday, 6 = Saturday
    const startDayOfWeek = firstDay.getDay();

    const weeks: CalendarWeek[] = [];
    let currentWeek: CalendarDay[] = [];

    // Fill leading days from previous month
    if (startDayOfWeek > 0) {
      const prevMonth = month === 0 ? 11 : month - 1;
      const prevYear = month === 0 ? year - 1 : year;
      const daysInPrevMonth = new Date(prevYear, prevMonth + 1, 0).getDate();

      for (let i = startDayOfWeek - 1; i >= 0; i--) {
        const day = daysInPrevMonth - i;
        currentWeek.push(this.makeDay(day, prevMonth, prevYear, false));
      }
    }

    // Fill days of current month
    for (let day = 1; day <= daysInMonth; day++) {
      currentWeek.push(this.makeDay(day, month, year, true));

      if (currentWeek.length === 7) {
        weeks.push({ days: currentWeek });
        currentWeek = [];
      }
    }

    // Fill trailing days from next month
    if (currentWeek.length > 0) {
      const nextMonth = month === 11 ? 0 : month + 1;
      const nextYear = month === 11 ? year + 1 : year;
      let nextDay = 1;
      while (currentWeek.length < 7) {
        currentWeek.push(this.makeDay(nextDay, nextMonth, nextYear, false));
        nextDay++;
      }
      weeks.push({ days: currentWeek });
    }

    return weeks;
  }

  private makeDay(
    date: number,
    month: number,
    year: number,
    isCurrentMonth: boolean,
  ): CalendarDay {
    const fullDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
    const isToday =
      date === this.today.getDate() &&
      month === this.today.getMonth() &&
      year === this.today.getFullYear();

    const interviews = this.getInterviewsForDate(fullDate, this.jobs());

    return {
      date,
      month,
      year,
      isCurrentMonth,
      isToday,
      fullDate,
      interviews,
    };
  }

  private getInterviewsForDate(dateStr: string, jobs: AppliedJob[]): MobileInterview[] {
    const result: MobileInterview[] = [];
    for (const job of jobs) {
      if (!job.interviewDates) continue;
      for (const iv of job.interviewDates) {
        const ivDateStr = this.extractDate(iv.date);
        if (ivDateStr === dateStr) {
          result.push({
            jobTitle: job.jobTitle,
            company: job.company,
            date: iv.date,
            startTime: iv.startTime || null,
            endTime: iv.endTime || null,
            type: iv.notes || '',
            notes: iv.notes || '',
          });
        }
      }
    }
    return result;
  }

  private extractDate(dateStr: string): string {
    try {
      const d = new Date(dateStr);
      return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
      ].join('-');
    } catch {
      return dateStr.slice(0, 10);
    }
  }

  private dateToStr(d: Date): string {
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  }

  // ── Helpers ────────────────────────────────────────────────

  interviewTypeLabel(notes: string): string {
    return notes || '';
  }

  interviewTypeColor(notes: string): string {
    const lower = (notes || '').toLowerCase();
    if (lower.includes('phone')) return '#6366f1';
    if (lower.includes('technical')) return '#3b82f6';
    if (lower.includes('behavioral')) return '#8b5cf6';
    if (lower.includes('onsite')) return '#f59e0b';
    if (lower.includes('final')) return '#22c55e';
    if (lower.includes('panel')) return '#f59e0b';
    return '#94a3b8';
  }

  formatTime(time: string | null): string {
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return time;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  formatTimeRange(start: string | null, end: string | null): string {
    if (!start) return '';
    const s = this.formatTime(start);
    if (!end) return s;
    return `${s} - ${this.formatTime(end)}`;
  }

  formatDuration(start: string | null, end: string | null): string {
    if (!start || !end) return '';
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) return '';
    if (mins < 60) return `${mins}m`;
    const hrs = mins / 60;
    return hrs % 1 === 0 ? `${hrs} hr${hrs > 1 ? 's' : ''}` : `${hrs.toFixed(1)} hrs`;
  }

  jobsWithInterviews = computed(() => {
    return this.jobs().filter(
      (j) => j.interviewDates && j.interviewDates.length > 0,
    );
  });

  hasInterviews = computed(() => {
    return this.jobsWithInterviews().length > 0;
  });
}
