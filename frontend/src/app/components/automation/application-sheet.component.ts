import { Component, inject, signal, Input, Output, EventEmitter, OnInit } from '@angular/core';
import { NgClass } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { ProfileService, UserProfile } from '../../services/profile.service';
import { ResumeService } from '../../services/resume.service';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-application-sheet',
  standalone: true,
  imports: [NgClass, FormsModule, RouterLink],
  template: `
    <div class="sheet-overlay" (click)="close()">
      <div class="sheet-panel" (click)="$event.stopPropagation()">
        <div class="sheet-header">
          <h2>Auto-Apply Assistant</h2>
          <button class="close-btn" (click)="close()" aria-label="Close">&times;</button>
        </div>

        <div class="sheet-body">
          <!-- Profile completeness -->
          <div class="section">
            <h3 class="section-title">Profile Completeness</h3>
            <div class="completeness-bar-container">
              <div class="completeness-bar">
                <div class="completeness-fill" [style.width.%]="completenessPercent()"></div>
              </div>
              <span class="completeness-text">{{ completenessPercent() }}%</span>
            </div>

            <div class="completeness-checks">
              <div class="check-item" [class.check-ok]="hasBasicInfo()">
                <span class="check-icon">{{ hasBasicInfo() ? '✓' : '✗' }}</span>
                <span>Basic Info (name, email, phone)</span>
              </div>
              <div class="check-item" [class.check-ok]="hasSkills()">
                <span class="check-icon">{{ hasSkills() ? '✓' : '✗' }}</span>
                <span>Skills</span>
              </div>
              <div class="check-item" [class.check-ok]="hasResume()">
                <span class="check-icon">{{ hasResume() ? '✓' : '✗' }}</span>
                <span>Resume Uploaded</span>
              </div>
            </div>

            @if (missingFields().length > 0) {
              <p class="missing-note">
                Missing: {{ missingFields().join(', ') }}.
                <a routerLink="/profile" (click)="close()">Complete your profile →</a>
              </p>
            }
          </div>

          <!-- Profile preview -->
          @if (profile(); as prof) {
            <div class="section">
              <h3 class="section-title">Profile Preview</h3>
              <div class="profile-preview">
                @if (prof.name) {
                  <div class="preview-row"><span class="preview-label">Name:</span> {{ prof.name }}</div>
                }
                @if (prof.email) {
                  <div class="preview-row"><span class="preview-label">Email:</span> {{ prof.email }}</div>
                }
                @if (prof.phone) {
                  <div class="preview-row"><span class="preview-label">Phone:</span> {{ prof.phone }}</div>
                }
                @if (prof.location) {
                  <div class="preview-row"><span class="preview-label">Location:</span> {{ prof.location }}</div>
                }
                @if (prof.skills?.length) {
                  <div class="preview-row">
                    <span class="preview-label">Skills:</span>
                    <span class="skill-tags">{{ prof.skills.slice(0, 8).join(', ') }}{{ prof.skills.length > 8 ? '...' : '' }}</span>
                  </div>
                }
                @if (prof.experience?.length) {
                  <div class="preview-row">
                    <span class="preview-label">Experience:</span> {{ prof.experience.length }} position(s)
                  </div>
                }
              </div>
            </div>
          }

          <!-- Custom instructions -->
          <div class="section">
            <h3 class="section-title">Custom Instructions</h3>
            <textarea
              [(ngModel)]="customInstructions"
              placeholder="Any special instructions for the AI agent? E.g., 'Use abbreviated name', 'Skip salary fields'..."
              class="instructions-input"
              rows="3"
            ></textarea>
          </div>

          <!-- Max steps -->
          <div class="section">
            <h3 class="section-title">Max Steps: {{ maxSteps() }}</h3>
            <input
              type="range"
              [ngModel]="maxSteps()"
              (ngModelChange)="maxSteps.set($event)"
              min="5"
              max="50"
              step="1"
              class="steps-slider"
            />
          </div>
        </div>

        <div class="sheet-footer">
          <button class="btn btn-secondary" (click)="close()">Cancel</button>
          <button
            class="btn btn-primary"
            (click)="startApply()"
            [disabled]="!url || isStarting()"
          >
            @if (isStarting()) {
              <span class="spinner" style="width:1rem;height:1rem;margin-right:0.25rem;"></span>
            }
            Start Auto-Apply
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .sheet-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.5);
      z-index: 1000;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    .sheet-panel {
      background: var(--color-card-bg);
      border-radius: 12px 12px 0 0;
      width: 100%;
      max-width: 540px;
      max-height: 85vh;
      display: flex;
      flex-direction: column;
      animation: slideUp 0.25s ease-out;
    }
    @keyframes slideUp {
      from { transform: translateY(100%); }
      to { transform: translateY(0); }
    }
    .sheet-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1rem 1.25rem;
      border-bottom: 1px solid var(--color-border);
    }
    .sheet-header h2 {
      font-size: 1.0625rem;
      font-weight: 600;
      margin: 0;
    }
    .close-btn {
      background: none;
      border: none;
      font-size: 1.5rem;
      color: var(--color-text-secondary);
      cursor: pointer;
      padding: 0;
      line-height: 1;
    }
    .close-btn:hover {
      color: var(--color-text);
    }
    .sheet-body {
      padding: 1rem 1.25rem;
      overflow-y: auto;
      flex: 1;
    }
    .sheet-footer {
      display: flex;
      gap: 0.75rem;
      justify-content: flex-end;
      padding: 1rem 1.25rem;
      border-top: 1px solid var(--color-border);
    }
    .section {
      margin-bottom: 1.25rem;
    }
    .section-title {
      font-size: 0.8125rem;
      font-weight: 600;
      margin: 0 0 0.5rem;
      color: var(--color-text);
    }

    /* Completeness */
    .completeness-bar-container {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
    .completeness-bar {
      flex: 1;
      height: 6px;
      background: var(--color-border);
      border-radius: 3px;
      overflow: hidden;
    }
    .completeness-fill {
      height: 100%;
      background: var(--color-primary);
      border-radius: 3px;
      transition: width 0.3s;
    }
    .completeness-text {
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--color-text);
      min-width: 30px;
    }
    .completeness-checks {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .check-item {
      font-size: 0.75rem;
      color: var(--color-text-secondary);
      display: flex;
      align-items: center;
      gap: 0.375rem;
    }
    .check-icon {
      font-weight: 700;
      width: 14px;
    }
    .check-ok .check-icon {
      color: var(--color-success);
    }
    .check-ok {
      color: var(--color-text);
    }
    .missing-note {
      font-size: 0.75rem;
      color: var(--color-danger);
      margin-top: 0.5rem;
    }
    .missing-note a {
      color: var(--color-primary);
    }

    /* Profile preview */
    .profile-preview {
      background: var(--color-bg);
      border-radius: var(--radius);
      padding: 0.5rem 0.75rem;
    }
    .preview-row {
      font-size: 0.75rem;
      padding: 0.125rem 0;
      color: var(--color-text);
    }
    .preview-label {
      font-weight: 500;
      color: var(--color-text-secondary);
    }
    .skill-tags {
      color: var(--color-primary);
    }

    /* Inputs */
    .instructions-input {
      width: 100%;
      box-sizing: border-box;
      padding: 0.5rem;
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      background: var(--color-card-bg);
      color: var(--color-text);
      font-family: inherit;
      font-size: 0.8125rem;
      resize: vertical;
      outline: none;
    }
    .instructions-input:focus {
      border-color: var(--color-primary);
    }
    .steps-slider {
      width: 100%;
      accent-color: var(--color-primary);
    }
  `],
})
export class ApplicationSheetComponent implements OnInit {
  private http = inject(HttpClient);
  private profileService = inject(ProfileService);
  private resumeService = inject(ResumeService);
  private authService = inject(AuthService);

  @Input() url: string = '';
  @Input() jobId: string = '';
  @Output() closeSheet = new EventEmitter<void>();
  @Output() taskStarted = new EventEmitter<string>(); // emits taskId

  profile = signal<any>(null);
  customInstructions = '';
  maxSteps = signal(20);
  isStarting = signal(false);

  completenessPercent = signal(0);
  hasBasicInfo = signal(false);
  hasSkills = signal(false);
  hasResume = signal(false);
  missingFields = signal<string[]>([]);

  ngOnInit(): void {
    this.loadProfile();
  }

  private loadProfile(): void {
    this.profileService.get().subscribe((profile) => {
      if (profile) {
        this.profile.set({
          name: this.authService.getCurrentUser()?.name || '',
          email: this.authService.getCurrentUser()?.email || '',
          phone: profile.phone,
          location: profile.location,
          summary: profile.summary,
          skills: profile.skills,
          experience: profile.experience,
          education: profile.education,
          languages: profile.languages,
        });
      }

      // Check completeness
      this.resumeService.getProfile().subscribe((resumeProfile) => {
        const hasResume = resumeProfile !== null && !!resumeProfile.id;
        const hasSkills = (profile?.skills && profile.skills.length > 0) || (resumeProfile?.skills && resumeProfile.skills.length > 0);
        const user = this.authService.getCurrentUser();
        const missing: string[] = [];

        if (!user?.name) missing.push('Name');
        if (!user?.email) missing.push('Email');
        if (!profile?.phone) missing.push('Phone');
        if (!hasResume) missing.push('Resume');
        if (!hasSkills) missing.push('Skills');

        const total = 3;
        let complete = 0;
        if (user?.name && user?.email && profile?.phone) complete++;
        if (hasSkills) complete++;
        if (hasResume) complete++;

        this.hasBasicInfo.set(!!(user?.name && user?.email && profile?.phone));
        this.hasSkills.set(hasSkills);
        this.hasResume.set(hasResume);
        this.missingFields.set(missing);
        this.completenessPercent.set(Math.round((complete / total) * 100));
      });
    });
  }

  startApply(): void {
    if (!this.url || this.isStarting()) return;
    this.isStarting.set(true);

    this.http
      .post<{ taskId: string }>(`${environment.apiUrl}/automation/start`, {
        url: this.url,
        jobId: this.jobId || undefined,
        customInstructions: this.customInstructions || undefined,
        maxSteps: this.maxSteps(),
      })
      .subscribe({
        next: (res) => {
          this.isStarting.set(false);
          this.taskStarted.emit(res.taskId);
          this.closeSheet.emit();
        },
        error: () => {
          this.isStarting.set(false);
        },
      });
  }

  close(): void {
    this.closeSheet.emit();
  }
}
