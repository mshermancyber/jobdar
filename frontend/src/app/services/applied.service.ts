import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface InterviewDate {
  date: string;
  startTime?: string;
  endTime?: string;
  company?: string;
  notes?: string;
  type?: 'phone' | 'technical' | 'behavioral' | 'onsite' | 'final';
}

export interface DailyInterview {
  applicationId: string;
  jobId: string;
  jobTitle: string;
  company: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  type: string | null;
  notes: string | null;
}

export interface DailyInterviewsResponse {
  date: string | null;
  interviews: DailyInterview[];
}

export interface InterviewEntry {
  applicationId: string;
  jobId: string;
  jobTitle: string;
  company: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  type: string | null;
  notes: string | null;
}

export interface InterviewsResponse {
  interviews: InterviewEntry[];
  date: string | null;
}

export interface AppliedJob {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  location: string;
  status: 'applied' | 'interviewing' | 'offer' | 'rejected';
  notes?: string;
  recruiterName: string | null;
  hiringManagerName: string | null;
  recruiterEmail: string | null;
  recruiterPhone: string | null;
  hiringManagerEmail: string | null;
  hiringManagerPhone: string | null;
  interviewCount: number;
  lastCommunicationDate: string | null;
  interviewDates: InterviewDate[];
  appliedDate: string;
  updatedDate: string;
}

export interface AppliedJobBackend {
  id: string;
  status: string;
  notes: string | null;
  appliedAt: string;
  updatedAt: string;
  recruiterName: string | null;
  hiringManagerName: string | null;
  recruiterEmail: string | null;
  recruiterPhone: string | null;
  hiringManagerEmail: string | null;
  hiringManagerPhone: string | null;
  interviewCount: number;
  lastCommunicationDate: string | null;
  interviewDates: InterviewDate[];
  job: {
    id: string;
    title: string;
    company: string;
    location: string;
    sector: string | null;
    description: string | null;
    url: string | null;
    source: string | null;
    postedAt: string | null;
  };
  matchScore: number | null;
  matchedSkills: string[] | null;
  missingSkills: string[] | null;
  reasoning: string | null;
}

export interface ApplicationResponse {
  application: AppliedJobBackend;
}

export interface ApplicationsListResponse {
  applications: AppliedJobBackend[];
}

function mapBackendToAppliedJob(item: AppliedJobBackend): AppliedJob {
  return {
    id: item.id,
    jobId: item.job.id,
    jobTitle: item.job.title,
    company: item.job.company,
    location: item.job.location,
    status: item.status as AppliedJob['status'],
    notes: item.notes || undefined,
    recruiterName: item.recruiterName || null,
    hiringManagerName: item.hiringManagerName || null,
    recruiterEmail: item.recruiterEmail || null,
    recruiterPhone: item.recruiterPhone || null,
    hiringManagerEmail: item.hiringManagerEmail || null,
    hiringManagerPhone: item.hiringManagerPhone || null,
    interviewCount: item.interviewCount || 0,
    lastCommunicationDate: item.lastCommunicationDate || null,
    interviewDates: item.interviewDates || [],
    appliedDate: item.appliedAt,
    updatedDate: item.updatedAt,
  };
}

export interface ApplyRequest {
  notes?: string;
  recruiterName?: string | null;
  hiringManagerName?: string | null;
  interviewCount?: number;
  lastCommunicationDate?: string | null;
  interviewDates?: InterviewDate[];
}

export interface UpdateStatusRequest {
  status?: string;
  notes?: string;
  recruiterName?: string | null;
  hiringManagerName?: string | null;
  interviewCount?: number;
  lastCommunicationDate?: string | null;
  interviewDates?: InterviewDate[];
}

export type JobStatus = 'applied' | 'interviewing' | 'offer' | 'rejected';

@Injectable({ providedIn: 'root' })
export class AppliedJobsService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/applied`;

  apply(jobId: string, request: ApplyRequest = {}): Observable<AppliedJob> {
    return this.http
      .post<ApplicationResponse>(`${this.baseUrl}/${jobId}`, request)
      .pipe(map((res) => mapBackendToAppliedJob(res.application)));
  }

  list(): Observable<AppliedJob[]> {
    return this.http
      .get<ApplicationsListResponse>(this.baseUrl)
      .pipe(
        map((res) =>
          (res.applications || []).map(mapBackendToAppliedJob)
        )
      );
  }

  updateStatus(
    jobId: string,
    request: UpdateStatusRequest
  ): Observable<AppliedJob> {
    return this.http
      .put<ApplicationResponse>(`${this.baseUrl}/${jobId}`, request)
      .pipe(map((res) => mapBackendToAppliedJob(res.application)));
  }

  remove(jobId: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${jobId}`);
  }

  getInterviews(date?: string): Observable<InterviewsResponse> {
    const params: Record<string, string> = {};
    if (date) params['date'] = date;
    return this.http.get<InterviewsResponse>(`${this.baseUrl}/interviews`, { params });
  }
}
