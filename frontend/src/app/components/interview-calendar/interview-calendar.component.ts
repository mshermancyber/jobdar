import { Component, input, output, computed, signal } from '@angular/core';
import { DatePipe, NgClass } from '@angular/common';
import { AppliedJob } from '../../services/applied.service';

export interface CalendarInterview {
  date: string;
  type?: string;
  startTime?: string;
  endTime?: string;
  company: string;
  jobTitle: string;
  notes: string | null;
}

interface DayCell {
  day: number | null;
  date: string;
  isToday: boolean;
  interviewCount: number;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Hours for daily schedule display (7AM - 5PM) */
const SCHEDULE_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

@Component({
  selector: 'app-interview-calendar',
  standalone: true,
  imports: [DatePipe, NgClass],
  templateUrl: './interview-calendar.component.html',
  styleUrls: ['./interview-calendar.component.scss'],
})
export class InterviewCalendarComponent {
  /** All applied jobs with interview data */
  jobs = input<AppliedJob[]>([]);

  /** Day names for the calendar grid header */
  dayNames = DAY_NAMES;

  /** Emitted when a date is clicked in the calendar */
  dateSelected = output<string>();

  /** Current displayed month (0-based) */
  currentMonth = signal(new Date().getMonth());
  currentYear = signal(new Date().getFullYear());

  /** Currently selected date filter (ISO date string) */
  selectedDate = signal<string | null>(null);

  /** Schedule hours array for template */
  scheduleHours = SCHEDULE_HOURS;

  today = new Date();
  todayStr = this.today.toISOString().split('T')[0];

  /** Current hour (0-23) for highlighting in schedule */
  currentHour = this.today.getHours();

  /** All interviews extracted from jobs, sorted by date ascending then time */
  allInterviews = computed<CalendarInterview[]>(() => {
    const interviews: CalendarInterview[] = [];
    for (const job of this.jobs()) {
      if (job.interviewDates && job.interviewDates.length > 0) {
        for (const iv of job.interviewDates) {
          interviews.push({
            date: iv.date,
            startTime: iv.startTime || undefined,
            endTime: iv.endTime || undefined,
            company: iv.company || job.company,
            jobTitle: job.jobTitle,
            notes: iv.notes || null,
          });
        }
      }
    }
    interviews.sort((a, b) => {
      const dc = new Date(a.date).getTime() - new Date(b.date).getTime();
      if (dc !== 0) return dc;
      const ta = a.startTime || '23:59';
      const tb = b.startTime || '23:59';
      return ta.localeCompare(tb);
    });
    return interviews;
  });

  /** Map of date string → count of interviews on that date */
  interviewCountMap = computed<Map<string, number>>(() => {
    const map = new Map<string, number>();
    for (const iv of this.allInterviews()) {
      const dk = iv.date.split('T')[0];
      map.set(dk, (map.get(dk) || 0) + 1);
    }
    return map;
  });

  /** Upcoming interviews (today and future, or filtered by selectedDate) */
  filteredInterviews = computed<CalendarInterview[]>(() => {
    const sel = this.selectedDate();
    if (sel) {
      return this.allInterviews().filter((iv) => iv.date.startsWith(sel));
    }
    return this.allInterviews().filter((iv) => iv.date.split('T')[0] >= this.todayStr);
  });

  /** Which date's schedule to show (selected or today) */
  scheduleDate = computed(() => this.selectedDate() || this.todayStr);

  /** Interviews for the daily schedule date */
  scheduleInterviews = computed<CalendarInterview[]>(() => {
    const dk = this.scheduleDate();
    return this.allInterviews().filter((iv) => iv.date.split('T')[0] === dk);
  });

  /** Group schedule interviews by hour (7-17) */
  scheduleByHour = computed<Map<number, CalendarInterview[]>>(() => {
    const map = new Map<number, CalendarInterview[]>();
    for (const iv of this.scheduleInterviews()) {
      const h = iv.startTime ? parseInt(iv.startTime.split(':')[0], 10) : -1;
      if (h >= 7 && h <= 17) {
        if (!map.has(h)) map.set(h, []);
        map.get(h)!.push(iv);
      }
    }
    return map;
  });

  /** Day cells for calendar grid */
  days = computed<DayCell[]>(() => {
    const month = this.currentMonth();
    const year = this.currentYear();

    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startDayOfWeek = firstDay.getDay();

    const cells: DayCell[] = [];
    for (let i = 0; i < startDayOfWeek; i++) {
      cells.push({ day: null, date: '', isToday: false, interviewCount: 0 });
    }

    const cm = this.interviewCountMap();
    for (let d = 1; d <= daysInMonth; d++) {
      const date = new Date(year, month, d);
      const ds = date.toISOString().split('T')[0];
      cells.push({
        day: d,
        date: ds,
        isToday: ds === this.todayStr,
        interviewCount: cm.get(ds) || 0,
      });
    }
    return cells;
  });

  monthLabel = computed(() => `${MONTH_NAMES[this.currentMonth()]} ${this.currentYear()}`);

  prevMonth(): void {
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

  onDateClick(day: DayCell): void {
    if (!day.date) return;
    if (this.selectedDate() === day.date) {
      this.selectedDate.set(null);
      this.dateSelected.emit('');
    } else {
      this.selectedDate.set(day.date);
      this.dateSelected.emit(day.date);
    }
  }

  clearFilter(): void {
    this.selectedDate.set(null);
    this.dateSelected.emit('');
  }

  /** Format time string to 12-hour display (e.g. "10:00" → "10:00 AM") */
  formatTime(time: string | null): string {
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return time;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  /** Format hour number to 12-hour label (e.g. 7 → "7:00 AM", 13 → "1:00 PM") */
  formatHour(hour: number): string {
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    return `${h12}:00 ${ampm}`;
  }

  /** Check if this hour is the current hour (for highlighting) */
  isCurrentHour(hour: number): boolean {
    return (
      this.scheduleDate() === this.todayStr &&
      hour === this.currentHour
    );
  }

  /** Format a start/end time range for display (e.g. "10:00 AM - 11:30 AM") */
  formatTimeRange(start: string | undefined, end: string | undefined): string {
    if (!start) return '';
    const s = this.formatTime(start);
    if (!end) return s;
    return `${s} - ${this.formatTime(end)}`;
  }

  /** Calculate and format duration between start and end times */
  formatDuration(start: string | undefined, end: string | undefined): string {
    if (!start || !end) return '';
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) return '';
    if (mins < 60) return `${mins}m`;
    const hrs = mins / 60;
    return hrs % 1 === 0 ? `${hrs} hr${hrs > 1 ? 's' : ''}` : `${hrs.toFixed(1)} hrs`;
  }

  /** Whether any interviews on the schedule date have start times */
  hasTimedInterviews(): boolean {
    return this.scheduleInterviews().some(iv => !!iv.startTime);
  }

  /** Build hourly slot data for the daily schedule grid */
  hourlySlots(): Array<{ hour: number; label: string; isHighlighted: boolean; interviews: CalendarInterview[] }> {
    const byHour = this.scheduleByHour();
    return SCHEDULE_HOURS.map(h => ({
      hour: h,
      label: this.formatHour(h),
      isHighlighted: this.isCurrentHour(h),
      interviews: byHour.get(h) || [],
    }));
  }
}
