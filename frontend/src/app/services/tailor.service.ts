import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface ResumeAdvice {
  emphasize: string[];
  addIfTrue: string[];
  rewrites: { original?: string; suggested: string }[];
  cached?: boolean;
}

export interface CoverLetterResponse {
  coverLetter: string;
  cached?: boolean;
}

@Injectable({ providedIn: 'root' })
export class TailorService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/tailor`;

  coverLetter(jobId: string, force = false): Observable<CoverLetterResponse> {
    return this.http.post<CoverLetterResponse>(`${this.baseUrl}/cover-letter`, { jobId, force });
  }

  resumeAdvice(jobId: string, force = false): Observable<ResumeAdvice> {
    return this.http.post<ResumeAdvice>(`${this.baseUrl}/resume-advice`, { jobId, force });
  }
}
