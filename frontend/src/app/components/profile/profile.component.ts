import { Component, inject, signal, OnInit, ViewChild } from '@angular/core';
import { FormBuilder, FormGroup, FormArray, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ProfileService, UserProfile } from '../../services/profile.service';
import { ProfileCompletenessService, CompletenessCheck } from '../../services/profile-completeness.service';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <div class="page-header">
      <h1>Your Profile</h1>
      <p>Manage your personal information for job applications</p>
    </div>

    @if (completeness(); as c) {
      <div class="completeness-bar" [class.complete]="c.isComplete">
        <div class="completeness-fill" [style.width.%]="c.completenessPercent"></div>
        <span class="completeness-text">{{ c.completenessPercent }}% complete</span>
      </div>
      @if (!c.isComplete) {
        <p class="completeness-missing">Missing: {{ c.missingFields.join(', ') }}</p>
      }
    }

    <div class="card" style="margin-bottom: 1.5rem;">
      <div class="auto-fill-section">
        <div>
          <h3 style="font-size:0.9375rem;font-weight:600;margin:0;">Auto-fill from Resume</h3>
          <p style="font-size:0.8125rem;color:var(--color-text-secondary);margin:0.25rem 0 0;">Upload a PDF resume to automatically populate your profile</p>
        </div>
        <div style="display:flex;gap:0.5rem;align-items:center;">
          <input
            #resumeInput
            type="file" accept=".pdf" style="display:none"
            (change)="onResumeSelected($event)"
          />
          <button class="btn btn-secondary btn-sm" (click)="resumeInput.click()" [disabled]="parsing()">
            {{ parsing() ? 'Parsing...' : 'Upload & Parse' }}
          </button>
        </div>
      </div>
      @if (parseError()) {
        <p style="color:var(--color-danger);font-size:0.8125rem;margin-top:0.5rem;">{{ parseError() }}</p>
      }
    </div>

    @if (loading()) {
      <div class="loading-center"><span class="spinner"></span></div>
    }

    <form [formGroup]="form" (ngSubmit)="save()" class="profile-form">
      <div class="card">
        <h2 class="section-title">Personal Info</h2>
        <div class="form-grid">
          <div class="form-group">
            <label>Phone</label>
            <input type="tel" formControlName="phone" placeholder="+1 (555) 123-4567" />
          </div>
          <div class="form-group">
            <label>Location</label>
            <input type="text" formControlName="location" placeholder="City, State" />
          </div>
          <div class="form-group">
            <label>Nationality</label>
            <input type="text" formControlName="nationality" placeholder="e.g. US Citizen" />
          </div>
        </div>
        <div class="form-grid" style="margin-top:0.75rem;">
          <div class="form-group">
            <label>Years of Experience</label>
            <input type="number" formControlName="experienceYears" min="0" max="50" placeholder="Total years of professional experience" />
          </div>
          <div class="form-group" style="justify-content: flex-end; align-items: flex-end;">
            <button type="button" class="btn btn-secondary btn-sm"
              (click)="deriveKeywords()"
              [disabled]="derivingKeywords()">
              {{ derivingKeywords() ? 'Generating...' : 'Auto-generate Keywords' }}
            </button>
          </div>
        </div>
        @if (derivedKeywords().length > 0) {
          <div style="margin-top:0.5rem; display:flex; flex-wrap:wrap; gap:0.25rem;">
            <span style="font-size:0.75rem; color:var(--color-text-secondary);">Derived:</span>
            @for (kw of derivedKeywords(); track kw) {
              <span class="skill-tag">{{ kw }}</span>
            }
          </div>
        }
        <div class="form-group" style="margin-top:0.75rem;">
          <label>Professional Summary</label>
          <textarea formControlName="summary" rows="3" placeholder="Brief professional summary..."></textarea>
        </div>
      </div>

      <div class="card">
        <h2 class="section-title">Skills</h2>
        <div formArrayName="skillsArray">
          @for (skill of skillsArray.controls; track $index; let i = $index) {
            <div class="array-row">
              <input [formControlName]="i" placeholder="Skill name" />
              <button type="button" class="btn-remove" (click)="removeSkill(i)">✕</button>
            </div>
          }
        </div>
        <button type="button" class="btn btn-secondary btn-sm" (click)="addSkill()">+ Add Skill</button>
      </div>

      <div class="card">
        <h2 class="section-title">Experience</h2>
        <div formArrayName="experienceArray">
          @for (exp of experienceArray.controls; track $index; let i = $index) {
            <div class="card section-card" [formGroupName]="i">
              <div class="form-grid">
                <div class="form-group"><label>Title</label><input formControlName="title" placeholder="Job Title" /></div>
                <div class="form-group"><label>Company</label><input formControlName="company" placeholder="Company Name" /></div>
              </div>
              <div class="form-grid">
                <div class="form-group"><label>Start Date</label><input formControlName="startDate" placeholder="YYYY-MM" /></div>
                <div class="form-group"><label>End Date</label><input formControlName="endDate" placeholder="YYYY-MM or Present" /></div>
              </div>
              <div class="form-group"><label>Description</label><textarea formControlName="description" rows="2" placeholder="Brief description"></textarea></div>
              <label style="display:flex;align-items:center;gap:0.5rem;font-weight:400;font-size:0.8125rem;margin-top:0.25rem;">
                <input type="checkbox" formControlName="current" /> Current position
              </label>
              <button type="button" class="btn btn-secondary btn-sm" (click)="removeExperience(i)" style="margin-top:0.5rem;">Remove</button>
            </div>
          }
        </div>
        <button type="button" class="btn btn-secondary btn-sm" (click)="addExperience()">+ Add Experience</button>
      </div>

      <div class="card">
        <h2 class="section-title">Education</h2>
        <div formArrayName="educationArray">
          @for (edu of educationArray.controls; track $index; let i = $index) {
            <div class="card section-card" [formGroupName]="i">
              <div class="form-grid">
                <div class="form-group"><label>Degree</label><input formControlName="degree" placeholder="e.g. B.S. Computer Science" /></div>
                <div class="form-group"><label>Institution</label><input formControlName="institution" placeholder="University Name" /></div>
              </div>
              <div class="form-grid">
                <div class="form-group"><label>Graduation Year</label><input type="number" formControlName="graduationYear" placeholder="YYYY" /></div>
                <div class="form-group"><label>GPA</label><input type="number" formControlName="gpa" placeholder="3.5" step="0.01" /></div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" (click)="removeEducation(i)">Remove</button>
            </div>
          }
        </div>
        <button type="button" class="btn btn-secondary btn-sm" (click)="addEducation()">+ Add Education</button>
      </div>

      <div class="card">
        <h2 class="section-title">Languages</h2>
        <div formArrayName="languagesArray">
          @for (lang of languagesArray.controls; track $index; let i = $index) {
            <div class="array-row" [formGroupName]="i">
              <input formControlName="language" placeholder="Language" style="flex:1;" />
              <select formControlName="proficiency" style="width:140px;">
                <option value="native">Native</option>
                <option value="fluent">Fluent</option>
                <option value="advanced">Advanced</option>
                <option value="intermediate">Intermediate</option>
                <option value="basic">Basic</option>
              </select>
              <button type="button" class="btn-remove" (click)="removeLanguage(i)">✕</button>
            </div>
          }
        </div>
        <button type="button" class="btn btn-secondary btn-sm" (click)="addLanguage()">+ Add Language</button>
      </div>

      <div class="card">
        <h2 class="section-title">Professional Links</h2>
        <div class="form-grid">
          <div class="form-group"><label>LinkedIn</label><input type="url" formControlName="linkedinUrl" placeholder="https://linkedin.com/in/..." /></div>
          <div class="form-group"><label>GitHub</label><input type="url" formControlName="githubUrl" placeholder="https://github.com/..." /></div>
          <div class="form-group"><label>Portfolio</label><input type="url" formControlName="portfolioUrl" placeholder="https://..." /></div>
        </div>
      </div>

      <div class="card">
        <h2 class="section-title">Work Authorization</h2>
        <div style="display:flex;gap:1.5rem;">
          <label style="display:flex;align-items:center;gap:0.5rem;font-weight:400;cursor:pointer;">
            <input type="checkbox" formControlName="visaSponsorship" /> Requires visa sponsorship
          </label>
          <label style="display:flex;align-items:center;gap:0.5rem;font-weight:400;cursor:pointer;">
            <input type="checkbox" formControlName="willingToRelocate" /> Willing to relocate
          </label>
        </div>
      </div>

      <div style="display:flex;gap:0.75rem;margin-top:1rem;">
        <button type="submit" class="btn btn-primary" [disabled]="saving() || !form.dirty">
          {{ saving() ? 'Saving...' : 'Save Profile' }}
        </button>
        @if (saved()) {
          <span style="color:var(--color-success);display:flex;align-items:center;gap:0.25rem;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
            Saved
          </span>
        }
      </div>
    </form>
  `,
  styles: [`
    .completeness-bar {
      position: relative; height: 1.5rem; background: var(--color-bg);
      border-radius: 9999px; overflow: hidden; margin-bottom: 0.5rem;
    }
    .completeness-fill { height: 100%; background: var(--color-warning); transition: width 0.3s ease; }
    .completeness-bar.complete .completeness-fill { background: var(--color-success); }
    .completeness-text {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-size: 0.75rem; font-weight: 600; color: var(--color-text);
    }
    .completeness-missing { font-size: 0.75rem; color: var(--color-warning); margin: 0 0 1rem; }
    .auto-fill-section { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
    .profile-form { display: flex; flex-direction: column; gap: 0.75rem; }
    .section-title { font-size: 0.9375rem; font-weight: 600; color: var(--color-text); margin-bottom: 0.75rem; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
    @media (max-width: 640px) { .form-grid { grid-template-columns: 1fr; } }
    .form-group { display: flex; flex-direction: column; gap: 0.25rem; }
    .form-group label { font-size: 0.8125rem; font-weight: 500; color: var(--color-text-secondary); }
    .form-group input, .form-group textarea, .form-group select {
      padding: 0.5rem 0.625rem; border: 1px solid var(--color-border);
      border-radius: var(--radius); background: var(--color-card-bg); color: var(--color-text);
      font-family: inherit; font-size: 0.875rem; outline: none; transition: border-color 0.15s ease;
    }
    .form-group input:focus, .form-group textarea:focus, .form-group select:focus { border-color: var(--color-primary); }
    .array-row { display: flex; gap: 0.5rem; align-items: center; margin-bottom: 0.5rem; }
    .btn-remove {
      display: flex; align-items: center; justify-content: center;
      width: 1.75rem; height: 1.75rem; padding: 0;
      border: 1px solid var(--color-border); border-radius: var(--radius);
      background: transparent; color: var(--color-text-secondary); cursor: pointer; font-size: 0.75rem; flex-shrink: 0;
    }
    .btn-remove:hover { border-color: var(--color-danger); color: var(--color-danger); }
    .section-card { margin-bottom: 0.5rem; }
  `],
})
export class ProfileComponent implements OnInit {
  private fb = inject(FormBuilder);
  private profileService = inject(ProfileService);
  private completenessService = inject(ProfileCompletenessService);
  private http = inject(HttpClient);

  form!: FormGroup;
  loading = signal(true);
  saving = signal(false);
  saved = signal(false);
  parsing = signal(false);
  parseError = signal('');
  completeness = signal<CompletenessCheck | null>(null);
  derivingKeywords = signal(false);
  derivedKeywords = signal<string[]>([]);

  get skillsArray(): FormArray { return this.form.get('skillsArray') as FormArray; }
  get experienceArray(): FormArray { return this.form.get('experienceArray') as FormArray; }
  get educationArray(): FormArray { return this.form.get('educationArray') as FormArray; }
  get languagesArray(): FormArray { return this.form.get('languagesArray') as FormArray; }

  ngOnInit(): void {
    this.form = this.fb.group({
      phone: [''], location: [''], nationality: [''], summary: [''],
      experienceYears: [0],
      skillsArray: this.fb.array([]), experienceArray: this.fb.array([]),
      educationArray: this.fb.array([]), languagesArray: this.fb.array([]),
      linkedinUrl: [''], githubUrl: [''], portfolioUrl: [''],
      visaSponsorship: [false], willingToRelocate: [false],
    });
    this.loadProfile();
    this.completenessService.checkCompleteness().subscribe((c) => this.completeness.set(c));
  }

  loadProfile(): void {
    this.loading.set(true);
    this.profileService.get().subscribe({
      next: (profile) => {
        if (profile) {
          this.form.patchValue({
            phone: profile.phone || '', location: profile.location || '',
            nationality: profile.nationality || '', summary: profile.summary || '',
            experienceYears: profile.experienceYears || 0,
            linkedinUrl: profile.linkedinUrl || '', githubUrl: profile.githubUrl || '',
            portfolioUrl: profile.portfolioUrl || '',
            visaSponsorship: profile.visaSponsorship || false,
            willingToRelocate: profile.willingToRelocate || false,
          });
          this.setFormArray('skillsArray', (profile.skills || []).map((s: any) => this.fb.control(typeof s === 'string' ? s : (s.name || ''))));
          this.setFormArray('experienceArray', (profile.experience || []).map((e: any) => this.fb.group({
            title: [e.title || ''], company: [e.company || ''],
            startDate: [e.startDate || ''], endDate: [e.endDate || ''],
            description: [e.description || ''], current: [!!e.current],
          })));
          this.setFormArray('educationArray', (profile.education || []).map((e: any) => this.fb.group({
            degree: [e.degree || ''], institution: [e.institution || ''],
            graduationYear: [e.graduationYear || ''], gpa: [e.gpa || ''],
          })));
          this.setFormArray('languagesArray', (profile.languages || []).map((l: any) => this.fb.group({
            language: [l.language || ''], proficiency: [l.proficiency || 'intermediate'],
          })));
        }
        this.loading.set(false);
        this.form.markAsPristine();
      },
      error: () => { this.loading.set(false); },
    });
  }

  setFormArray(name: string, groups: any[]): void {
    const arr = this.form.get(name) as FormArray;
    arr.clear();
    groups.forEach((g) => arr.push(g));
  }

  addSkill(): void { this.skillsArray.push(this.fb.control('')); this.form.markAsDirty(); }
  removeSkill(i: number): void { this.skillsArray.removeAt(i); this.form.markAsDirty(); }

  addExperience(): void {
    this.experienceArray.push(this.fb.group({
      title: [''], company: [''], startDate: [''], endDate: [''],
      description: [''], current: [false],
    }));
    this.form.markAsDirty();
  }
  removeExperience(i: number): void { this.experienceArray.removeAt(i); this.form.markAsDirty(); }

  addEducation(): void {
    this.educationArray.push(this.fb.group({
      degree: [''], institution: [''], graduationYear: [''], gpa: [''],
    }));
    this.form.markAsDirty();
  }
  removeEducation(i: number): void { this.educationArray.removeAt(i); this.form.markAsDirty(); }

  addLanguage(): void {
    this.languagesArray.push(this.fb.group({ language: [''], proficiency: ['intermediate'] }));
    this.form.markAsDirty();
  }
  removeLanguage(i: number): void { this.languagesArray.removeAt(i); this.form.markAsDirty(); }

  deriveKeywords(): void {
    this.derivingKeywords.set(true);
    this.http.post<{ keywords: string[]; count: number }>(
      `${environment.apiUrl}/profile/derive-terms`,
      {}
    ).subscribe({
      next: (result) => {
        this.derivedKeywords.set(result.keywords);
        this.derivingKeywords.set(false);
      },
      error: (err) => {
        console.error('Failed to derive search keywords:', err);
        this.derivingKeywords.set(false);
      },
    });
  }

  save(): void {
    if (!this.form.dirty) return;
    this.saving.set(true);
    this.saved.set(false);
    const raw = this.form.getRawValue();
    const profile: Partial<UserProfile> = {
      phone: raw.phone || null, location: raw.location || null,
      nationality: raw.nationality || null, summary: raw.summary || null,
      experienceYears: raw.experienceYears || 0,
      skills: (raw.skillsArray || []).filter((s: string) => s.trim()),
      experience: (raw.experienceArray || []).map((e: any) => ({
        title: e.title, company: e.company, startDate: e.startDate,
        endDate: e.endDate || null, current: !!e.current, description: e.description,
      })),
      education: (raw.educationArray || []).map((e: any) => ({
        degree: e.degree, institution: e.institution,
        graduationYear: e.graduationYear ? parseInt(e.graduationYear, 10) : 0,
        gpa: e.gpa ? parseFloat(e.gpa) : null,
      })),
      languages: (raw.languagesArray || []).map((l: any) => ({
        language: l.language, proficiency: l.proficiency,
      })),
      linkedinUrl: raw.linkedinUrl || null, githubUrl: raw.githubUrl || null,
      portfolioUrl: raw.portfolioUrl || null,
      visaSponsorship: !!raw.visaSponsorship, willingToRelocate: !!raw.willingToRelocate,
    };
    this.profileService.update(profile).subscribe({
      next: () => {
        this.saving.set(false); this.saved.set(true);
        this.form.markAsPristine();
        this.completenessService.checkCompleteness().subscribe((c) => this.completeness.set(c));
      },
      error: () => { this.saving.set(false); },
    });
  }

  onResumeSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.parsing.set(true);
    this.parseError.set('');
    this.profileService.parseResume(file).subscribe({
      next: (data: any) => {
        this.parsing.set(false);
        if (data.phone) this.form.patchValue({ phone: data.phone });
        if (data.location) this.form.patchValue({ location: data.location });
        if (data.nationality) this.form.patchValue({ nationality: data.nationality });
        if (data.summary) this.form.patchValue({ summary: data.summary });
        if (data.linkedinUrl) this.form.patchValue({ linkedinUrl: data.linkedinUrl });
        if (data.githubUrl) this.form.patchValue({ githubUrl: data.githubUrl });
        if (data.portfolioUrl) this.form.patchValue({ portfolioUrl: data.portfolioUrl });
        if (data.skills?.length) this.setFormArray('skillsArray', data.skills.map((s: string) => this.fb.control(s)));
        if (data.experience?.length) {
          this.setFormArray('experienceArray', data.experience.map((e: any) => this.fb.group({
            title: [e.title || ''], company: [e.company || ''],
            startDate: [e.startDate || ''], endDate: [e.endDate || ''],
            description: [e.description || ''], current: [false],
          })));
        }
        if (data.education?.length) {
          this.setFormArray('educationArray', data.education.map((e: any) => this.fb.group({
            degree: [e.degree || ''], institution: [e.institution || ''],
            graduationYear: [e.graduationYear || ''], gpa: [e.gpa || ''],
          })));
        }
        if (data.languages?.length) {
          this.setFormArray('languagesArray', data.languages.map((l: any) => this.fb.group({
            language: [l.language || ''], proficiency: [l.proficiency || 'intermediate'],
          })));
        }
        this.form.markAsDirty();
      },
      error: (err) => {
        this.parsing.set(false);
        this.parseError.set(err?.error?.message || 'Failed to parse resume');
      },
    });
  }
}
