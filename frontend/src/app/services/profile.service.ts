import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface Experience {
  title: string;
  company: string;
  startDate: string;
  endDate: string | null;
  current: boolean;
  description: string;
}

export interface Education {
  degree: string;
  institution: string;
  graduationYear: number;
  gpa: number | null;
}

export interface Language {
  language: string;
  proficiency: 'beginner' | 'intermediate' | 'advanced' | 'native';
}

export interface UserProfile {
  userId: string;
  phone: string | null;
  location: string | null;
  nationality: string | null;
  summary: string | null;
  experienceYears: number;
  skills: string[];
  experience: Experience[];
  education: Education[];
  languages: Language[];
  linkedinUrl: string | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  visaSponsorship: boolean;
  willingToRelocate: boolean;
  updatedAt: string | null;
}

interface ProfileBackend {
  user_id: string;
  phone: string | null;
  location: string | null;
  nationality: string | null;
  summary: string | null;
  experience_years: number | null;
  skills: string[];
  experience: Experience[];
  education: Education[];
  languages: Language[];
  linkedin_url: string | null;
  portfolio_url: string | null;
  github_url: string | null;
  visa_sponsorship: boolean;
  willing_to_relocate: boolean;
  updated_at: string | null;
}

interface ProfileResponse {
  profile: ProfileBackend | null;
}

interface ParsedProfileResponse {
  profile: {
    name: string | null;
    email: string | null;
    phone: string | null;
    location: string | null;
    summary: string | null;
    skills: string[];
    experience: Experience[];
    education: Education[];
  };
}

function mapBackendToProfile(backend: ProfileBackend | null): UserProfile | null {
  if (!backend) return null;
  return {
    userId: backend.user_id,
    phone: backend.phone || null,
    location: backend.location || null,
    nationality: backend.nationality || null,
    summary: backend.summary || null,
    experienceYears: backend.experience_years || 0,
    skills: backend.skills || [],
    experience: backend.experience || [],
    education: backend.education || [],
    languages: backend.languages || [],
    linkedinUrl: backend.linkedin_url || null,
    portfolioUrl: backend.portfolio_url || null,
    githubUrl: backend.github_url || null,
    visaSponsorship: backend.visa_sponsorship || false,
    willingToRelocate: backend.willing_to_relocate || false,
    updatedAt: backend.updated_at || null,
  };
}

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/profile`;

  get(): Observable<UserProfile | null> {
    return this.http
      .get<ProfileResponse>(this.baseUrl)
      .pipe(map((res) => mapBackendToProfile(res.profile)));
  }

  update(profile: Partial<UserProfile>): Observable<UserProfile> {
    // Map frontend camelCase to backend snake_case
    const body: Record<string, unknown> = {};
    if (profile.phone !== undefined) body['phone'] = profile.phone;
    if (profile.location !== undefined) body['location'] = profile.location;
    if (profile.nationality !== undefined) body['nationality'] = profile.nationality;
    if (profile.summary !== undefined) body['summary'] = profile.summary;
    if (profile.experienceYears !== undefined) body['experienceYears'] = profile.experienceYears;
    if (profile.skills !== undefined) body['skills'] = profile.skills;
    if (profile.experience !== undefined) body['experience'] = profile.experience;
    if (profile.education !== undefined) body['education'] = profile.education;
    if (profile.languages !== undefined) body['languages'] = profile.languages;
    if (profile.linkedinUrl !== undefined) body['linkedinUrl'] = profile.linkedinUrl;
    if (profile.portfolioUrl !== undefined) body['portfolioUrl'] = profile.portfolioUrl;
    if (profile.githubUrl !== undefined) body['githubUrl'] = profile.githubUrl;
    if (profile.visaSponsorship !== undefined) body['visaSponsorship'] = profile.visaSponsorship;
    if (profile.willingToRelocate !== undefined) body['willingToRelocate'] = profile.willingToRelocate;

    return this.http
      .put<ProfileResponse>(this.baseUrl, body)
      .pipe(map((res) => mapBackendToProfile(res.profile)!));
  }

  parseResume(file: File): Observable<Record<string, unknown>> {
    const formData = new FormData();
    formData.append('resume', file);
    return this.http
      .post<{ data: Record<string, unknown> }>(`${this.baseUrl}/parse-resume`, formData)
      .pipe(map((res) => res.data));
  }
}
