import { Injectable, inject, signal } from '@angular/core';
import { Observable, forkJoin, map } from 'rxjs';

import { ProfileService, UserProfile } from './profile.service';
import { ResumeService } from './resume.service';
import { AuthService } from './auth.service';

export interface CompletenessCheck {
  hasResume: boolean;
  hasSkills: boolean;
  hasBasicInfo: boolean;
  missingFields: string[];
  isComplete: boolean;
  completenessPercent: number;
}

@Injectable({ providedIn: 'root' })
export class ProfileCompletenessService {
  private profileService = inject(ProfileService);
  private resumeService = inject(ResumeService);
  private authService = inject(AuthService);

  /** Signal tracking the latest completeness state */
  readonly completeness = signal<CompletenessCheck>({
    hasResume: false,
    hasSkills: false,
    hasBasicInfo: false,
    missingFields: [],
    isComplete: false,
    completenessPercent: 0,
  });

  /** Check profile completeness and update the signal. */
  checkCompleteness(): Observable<CompletenessCheck> {
    return forkJoin({
      profile: this.profileService.get(),
      resumeProfile: this.resumeService.getProfile(),
    }).pipe(
      map(({ profile, resumeProfile }) => {
        const user = this.authService.getCurrentUser();

        const hasResume = resumeProfile !== null && !!resumeProfile.id;
        const hasSkills =
          (profile?.skills && profile.skills.length > 0) ||
          (resumeProfile?.skills && resumeProfile.skills.length > 0);

        const missingFields: string[] = [];

        if (!user?.name || !user?.email) {
          if (!user?.name) missingFields.push('Name');
          if (!user?.email) missingFields.push('Email');
        }
        if (!profile?.phone) missingFields.push('Phone');
        if (!profile?.location) missingFields.push('Location');

        const hasBasicInfo = missingFields.length === 0;

        if (!hasResume) missingFields.push('Resume upload');
        if (!hasSkills) missingFields.push('Skills extracted');

        // Compute completeness percentage
        const totalChecks = 3; // resume, skills, basic info
        let completed = 0;
        if (hasResume) completed++;
        if (hasSkills) completed++;
        if (hasBasicInfo) completed++;

        const result: CompletenessCheck = {
          hasResume,
          hasSkills,
          hasBasicInfo,
          missingFields,
          isComplete: hasResume && hasSkills && hasBasicInfo,
          completenessPercent: Math.round((completed / totalChecks) * 100),
        };

        this.completeness.set(result);
        return result;
      })
    );
  }
}
