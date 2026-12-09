import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface ResumeProfile {
  id: string;
  filename: string;
  uploadDate: string;
  skills: Skill[];
  experienceAreas: string[];
  seniorityLevel: string;
  domains: string[];
  keywords: string[];
}

export interface Skill {
  name: string;
  proficiency: 'beginner' | 'intermediate' | 'advanced' | 'expert';
}

@Injectable({ providedIn: 'root' })
export class ResumeService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/resumes`;

  upload(file: File): Observable<ResumeProfile> {
    const formData = new FormData();
    formData.append('resume', file);
    return this.http.post<any>(`${this.baseUrl}/upload`, formData).pipe(
      map((res) => this.mapResponse(res))
    );
  }

  getProfile(): Observable<ResumeProfile> {
    return this.http.get<any>(`${this.baseUrl}/me`).pipe(
      map((res) => this.mapResponse(res))
    );
  }

  deleteResume(): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/me`);
  }

  private mapResponse(res: any): ResumeProfile {
    const resume = res?.resume;
    const profile = res?.profile;
    return {
      id: resume?.id ?? '',
      filename: resume?.originalName ?? '',
      uploadDate: resume?.createdAt ?? '',
      skills: (profile?.skills ?? []).map((s: any) => ({
        name: s.name,
        proficiency: this.mapLevel(s.level),
      })),
      experienceAreas: (profile?.experience ?? []).map((e: any) => e.area ?? e),
      seniorityLevel: profile?.seniority ?? '',
      domains: profile?.domains ?? [],
      keywords: profile?.keywords ?? [],
    };
  }

  private mapLevel(level: string): 'beginner' | 'intermediate' | 'advanced' | 'expert' {
    const l = (level || '').toLowerCase();
    if (l.includes('expert') || l.includes('master')) return 'expert';
    if (l.includes('advanced') || l.includes('senior')) return 'advanced';
    if (l.includes('beginner') || l.includes('junior') || l.includes('basic')) return 'beginner';
    return 'intermediate';
  }
}
