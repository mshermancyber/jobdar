import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  reasoning: string;
  sector?: string;
  url?: string;
  source?: string;
  postedAt?: string;
  createdAt?: string;
  requiredYears?: number | null;
  aiScore?: number | null;
  aiReasoning?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salarySource?: string | null;
}

export interface JobStats {
  totalJobs: number;
  averageScore: number;
  topSectors: { sector: string; count: number }[];
}

export interface JobParams {
  page?: number;
  limit?: number;
  sort?: string;
  sector?: string;
  location?: string;
  minScore?: number;
  search?: string;
  newSince?: number;
}

@Injectable({ providedIn: 'root' })
export class JobService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/jobs`;

  getJobs(params?: JobParams): Observable<{ jobs: Job[]; total: number; page: number; totalPages: number }> {
    let httpParams = new HttpParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          httpParams = httpParams.set(key, String(value));
        }
      });
    }
    return this.http.get<{ jobs: Job[]; pagination: { page: number; limit: number; total: number; totalPages: number } }>(
      this.baseUrl,
      { params: httpParams },
    ).pipe(map(res => ({
      jobs: res.jobs,
      total: res.pagination.total,
      page: res.pagination.page,
      totalPages: res.pagination.totalPages,
    })));
  }

  getJob(id: string): Observable<Job> {
    return this.http.get<{ job: Job }>(`${this.baseUrl}/${id}`).pipe(map(res => res.job));
  }

  getStats(): Observable<JobStats> {
    return this.http.get<JobStats>(`${this.baseUrl}/stats`);
  }

  hideJob(jobId: string): Observable<{ hidden: boolean }> {
    return this.http.post<{ hidden: boolean }>(`${this.baseUrl}/${jobId}/hide`, {});
  }

  unhideJob(jobId: string): Observable<{ hidden: boolean }> {
    return this.http.delete<{ hidden: boolean }>(`${this.baseUrl}/${jobId}/hide`);
  }

  importUrl(url: string): Observable<{ job: Job }> {
    return this.http.post<{ job: Job }>(`${this.baseUrl}/import-url`, { url });
  }

  refreshDescription(jobId: string): Observable<{ description: string; salaryMin: number | null; salaryMax: number | null; salarySource: string | null; salaryUpdated: boolean }> {
    return this.http.post<{ description: string; salaryMin: number | null; salaryMax: number | null; salarySource: string | null; salaryUpdated: boolean }>(
      `${this.baseUrl}/${jobId}/refresh-description`, {}
    );
  }
}
