import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface SavedJob {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  location: string;
  notes: string | null;
  savedAt: string;
  url: string | null;
  source: string | null;
}

interface SavedJobBackend {
  id: string;
  user_id: string;
  job_id: string;
  notes: string | null;
  saved_at: string;
  job: {
    id: string;
    title: string;
    company: string;
    location: string;
    url: string | null;
    source: string | null;
  };
}

interface SavedListResponse {
  saved: SavedJobBackend[];
}

interface SavedResponse {
  saved: SavedJobBackend;
}

function mapBackendToSavedJob(item: SavedJobBackend): SavedJob {
  return {
    id: item.id,
    jobId: item.job_id,
    jobTitle: item.job.title,
    company: item.job.company,
    location: item.job.location,
    notes: item.notes || null,
    savedAt: item.saved_at,
    url: item.job.url || null,
    source: item.job.source || null,
  };
}

@Injectable({ providedIn: 'root' })
export class SavedJobsService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/saved`;

  save(jobId: string): Observable<SavedJob> {
    return this.http
      .post<SavedResponse>(`${this.baseUrl}/${jobId}`, {})
      .pipe(map((res) => mapBackendToSavedJob(res.saved)));
  }

  list(): Observable<SavedJob[]> {
    return this.http
      .get<SavedListResponse>(this.baseUrl)
      .pipe(map((res) => (res.saved || []).map(mapBackendToSavedJob)));
  }

  updateNotes(jobId: string, notes: string): Observable<SavedJob> {
    return this.http
      .patch<SavedResponse>(`${this.baseUrl}/${jobId}`, { notes })
      .pipe(map((res) => mapBackendToSavedJob(res.saved)));
  }

  remove(jobId: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${jobId}`);
  }
}
