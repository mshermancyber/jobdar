import { Component, inject, signal, OnInit, ElementRef, ViewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ResumeService, ResumeProfile } from '../../services/resume.service';

@Component({
  selector: 'app-resume',
  standalone: true,
  imports: [DatePipe],
  template: `
    <div class="page-header">
      <h1>Your Resume</h1>
      <p>Upload your resume to get personalized job matches</p>
    </div>

    <!-- Upload zone -->
    <div
      class="upload-zone card"
      [class.drag-over]="dragOver()"
      (dragover)="onDragOver($event)"
      (dragleave)="onDragLeave()"
      (drop)="onDrop($event)"
    >
      <input
        #fileInput
        type="file"
        accept=".pdf,.doc,.docx,.txt"
        style="display: none;"
        (change)="onFileSelected($event)"
      />
      <div class="upload-content">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" stroke-width="1.5">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
        <p class="upload-text">
          @if (!dragOver()) {
            Drag & drop your resume here, or <button type="button" class="upload-link" (click)="fileInput.click()">browse files</button>
          } @else {
            Drop your file here
          }
        </p>
        <p class="upload-hint">PDF, DOC, DOCX, or TXT — max 5MB</p>
      </div>
    </div>

    @if (uploading()) {
      <div class="loading-center">
        <span class="spinner"></span>
        <span style="margin-left:0.75rem;color:var(--color-text-secondary);">Uploading & analyzing resume...</span>
      </div>
    }

    @if (uploadError()) {
      <div class="card" style="text-align:center; color: var(--color-danger); margin-top: 1rem;">
        <p>{{ uploadError() }}</p>
      </div>
    }

    <!-- Current Resume Profile -->
    @if (profile()) {
      <div class="card" style="margin-top: 1.5rem;">
        <div class="profile-header">
          <div>
            <h2 class="profile-filename">{{ profile()!.filename }}</h2>
            <p class="profile-date">Uploaded {{ profile()!.uploadDate | date:'medium' }}</p>
          </div>
          <div class="profile-actions">
            <button class="btn btn-primary btn-sm" (click)="fileInput.click()">Upload New</button>
            <button class="btn btn-secondary btn-sm" (click)="deleteResume()">Delete</button>
          </div>
        </div>
      </div>
    }

    <!-- Parsed Profile Details -->
    @if (profile()) {
      <div class="profile-details">
        <!-- Skills -->
        @if (profile()!.skills.length > 0) {
          <div class="card">
            <h3 class="section-title">Skills</h3>
            <div class="skills-grid">
              @for (skill of profile()!.skills; track skill.name) {
                <span class="skill-badge" [class]="'skill-' + skill.proficiency">
                  {{ skill.name }}
                  <span class="skill-level">{{ skill.proficiency }}</span>
                </span>
              }
            </div>
          </div>
        }

        <!-- Seniority & Experience -->
        <div class="details-row">
          @if (profile()!.seniorityLevel) {
            <div class="card detail-card">
              <h3 class="section-title">Seniority</h3>
              <span class="detail-value">{{ profile()!.seniorityLevel }}</span>
            </div>
          }

          @if (profile()!.experienceAreas.length > 0) {
            <div class="card detail-card">
              <h3 class="section-title">Experience Areas</h3>
              <div class="tag-list">
                @for (area of profile()!.experienceAreas; track area) {
                  <span class="tag">{{ area }}</span>
                }
              </div>
            </div>
          }
        </div>

        <!-- Domains -->
        @if (profile()!.domains.length > 0) {
          <div class="card">
            <h3 class="section-title">Domains</h3>
            <div class="tag-list">
              @for (domain of profile()!.domains; track domain) {
                <span class="tag">{{ domain }}</span>
              }
            </div>
          </div>
        }

        <!-- Keywords -->
        @if (profile()!.keywords.length > 0) {
          <div class="card">
            <h3 class="section-title">Keywords</h3>
            <div class="tag-list">
              @for (kw of profile()!.keywords; track kw) {
                <span class="tag tag-keyword">{{ kw }}</span>
              }
            </div>
          </div>
        }
      </div>
    }

    @if (!profile() && !uploading()) {
      <div class="empty-state">
        <p>No resume uploaded yet.</p>
      </div>
    }
  `,
  styles: [`
    .upload-zone {
      border: 2px dashed var(--color-border);
      border-radius: var(--radius-lg);
      padding: 2.5rem 1.5rem;
      text-align: center;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .upload-zone:hover,
    .upload-zone.drag-over {
      border-color: var(--color-primary);
      background: var(--color-primary-light);
    }
    .upload-text {
      font-size: 1rem;
      color: var(--color-text);
      margin: 0.75rem 0 0.25rem;
    }
    .upload-link {
      background: none;
      border: none;
      color: var(--color-primary);
      font-weight: 600;
      cursor: pointer;
      font-size: 1rem;
      text-decoration: underline;
    }
    .upload-hint {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
    }

    .profile-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .profile-filename {
      font-size: 1.0625rem;
      font-weight: 600;
    }
    .profile-date {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      margin-top: 0.125rem;
    }
    .profile-actions {
      display: flex;
      gap: 0.5rem;
    }

    .profile-details {
      margin-top: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }
    .section-title {
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--color-text);
      margin-bottom: 0.625rem;
      text-transform: uppercase;
      letter-spacing: 0.025em;
    }

    .skills-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .skill-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      padding: 0.375rem 0.75rem;
      font-size: 0.8125rem;
      font-weight: 500;
      border-radius: 9999px;
    }
    .skill-beginner { background: rgba(148, 163, 184, 0.12); color: var(--color-text-secondary); }
    .skill-intermediate { background: rgba(59, 130, 246, 0.15); color: #60a5fa; }
    .skill-advanced { background: rgba(34, 197, 94, 0.15); color: #4ade80; }
    .skill-expert { background: rgba(234, 179, 8, 0.15); color: #facc15; }
    :host-context([data-theme="light"]) .skill-beginner { background: #f1f5f9; color: #475569; }
    :host-context([data-theme="light"]) .skill-intermediate { background: #dbeafe; color: #1e40af; }
    :host-context([data-theme="light"]) .skill-advanced { background: #dcfce7; color: #166534; }
    :host-context([data-theme="light"]) .skill-expert { background: #fef9c3; color: #854d0e; }
    .skill-level {
      font-size: 0.6875rem;
      opacity: 0.7;
      text-transform: uppercase;
    }

    .details-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    .detail-card {
      min-height: 100%;
    }
    .detail-value {
      font-size: 1.0625rem;
      font-weight: 600;
      color: var(--color-primary);
    }

    .tag-list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem;
    }
    .tag {
      display: inline-block;
      padding: 0.25rem 0.625rem;
      font-size: 0.8125rem;
      background: var(--color-bg);
      color: var(--color-text);
      border: 1px solid var(--color-border);
      border-radius: 9999px;
    }
    .tag-keyword {
      background: var(--color-primary-light);
      border-color: transparent;
      color: var(--color-primary);
    }

    @media (max-width: 640px) {
      .details-row {
        grid-template-columns: 1fr;
      }
      .profile-header {
        flex-direction: column;
      }
    }
  `],
})
export class ResumeComponent implements OnInit {
  private resumeService = inject(ResumeService);

  @ViewChild('fileInput', { static: true }) fileInput!: ElementRef<HTMLInputElement>;

  profile = signal<ResumeProfile | null>(null);
  loading = signal(true);
  uploading = signal(false);
  uploadError = signal('');
  dragOver = signal(false);

  ngOnInit(): void {
    this.loadProfile();
  }

  loadProfile(): void {
    this.loading.set(true);
    this.resumeService.getProfile().subscribe({
      next: (profile) => {
        this.profile.set(profile);
        this.loading.set(false);
      },
      error: () => {
        this.profile.set(null);
        this.loading.set(false);
      },
    });
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(true);
  }

  onDragLeave(): void {
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) this.uploadFile(file);
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) this.uploadFile(file);
  }

  uploadFile(file: File): void {
    this.uploading.set(true);
    this.uploadError.set('');
    this.resumeService.upload(file).subscribe({
      next: (profile) => {
        this.profile.set(profile);
        this.uploading.set(false);
      },
      error: (err) => {
        this.uploading.set(false);
        this.uploadError.set(err?.error?.message || 'Upload failed. Please try again.');
      },
    });
  }

  deleteResume(): void {
    this.resumeService.deleteResume().subscribe({
      next: () => {
        this.profile.set(null);
      },
    });
  }
}
