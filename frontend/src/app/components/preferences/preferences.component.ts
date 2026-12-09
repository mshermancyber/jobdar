import { Component, inject, signal, OnInit } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { PreferencesService, UserPreferences } from '../../services/preferences.service';

const PREDEFINED_LOCATIONS = [
  'Remote',
  'New York, NY',
  'San Francisco, CA',
  'Seattle, WA',
  'Austin, TX',
  'Chicago, IL',
  'Boston, MA',
  'Los Angeles, CA',
  'Denver, CO',
  'Atlanta, GA',
  'Washington, DC',
  'Portland, OR',
];

const METRO_REGIONS: { key: string; label: string }[] = [
  { key: 'metro:ny', label: 'New York (NYC, Long Island, Westchester)' },
  { key: 'metro:nj', label: 'New Jersey (All)' },
  { key: 'metro:tx', label: 'Texas (Austin, DFW, Houston, Plano)' },
  { key: 'metro:fl', label: 'Florida (Tampa, Orlando, Miami)' },
];

const PREDEFINED_SECTORS = [
  'Technology',
  'Finance',
  'Healthcare',
  'Education',
  'Government',
  'Retail',
  'Manufacturing',
  'Consulting',
  'Energy',
  'Media',
];

@Component({
  selector: 'app-preferences',
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <div class="page-header">
      <h1>Preferences</h1>
      <p>Set your job search preferences to filter results</p>
    </div>

    @if (loading()) {
      <div class="loading-center"><span class="spinner"></span></div>
    }

    @if (!loading()) {
      <form [formGroup]="form" (ngSubmit)="onSubmit()">
        <!-- Locations -->
        <div class="card" style="margin-bottom: 1rem;">
          <h3 class="section-title">Locations</h3>
          <p class="section-desc">Select preferred work locations</p>
          <div class="chip-grid">
            @for (loc of predefinedLocations; track loc) {
              <label class="chip" [class.chip-selected]="isSelected('locations', loc)">
                <input
                  type="checkbox"
                  [value]="loc"
                  (change)="toggleSelection('locations', loc)"
                  style="display:none;"
                />
                {{ loc }}
              </label>
            }
          </div>
          <h4 class="section-subtitle">Metro Areas</h4>
          <div class="chip-grid">
            @for (metro of metroRegions; track metro.key) {
              <label class="chip metro-chip" [class.chip-selected]="isSelected('locations', metro.key)">
                <input
                  type="checkbox"
                  [value]="metro.key"
                  (change)="toggleSelection('locations', metro.key)"
                  style="display:none;"
                />
                {{ metro.label }}
              </label>
            }
          </div>
          <div class="custom-input-row">
            <input
              type="text"
              class="form-input"
              placeholder="Add a custom location..."
              [value]="customLocation()"
              (input)="customLocation.set($any($event.target).value)"
              (keydown.enter)="addCustomLocation(); $event.preventDefault()"
            />
            <button type="button" class="btn btn-secondary btn-sm" (click)="addCustomLocation()">Add</button>
          </div>
          @if (selectedLocations().length > 0) {
            <div class="selected-chips">
              @for (loc of selectedLocations(); track loc) {
                <span class="selected-chip">
                  {{ loc }}
                  <button type="button" class="chip-remove" (click)="toggleSelection('locations', loc)">&times;</button>
                </span>
              }
            </div>
          }
        </div>

        <!-- Sectors -->
        <div class="card" style="margin-bottom: 1rem;">
          <h3 class="section-title">Sectors</h3>
          <p class="section-desc">Select industries you're interested in</p>
          <div class="chip-grid">
            @for (sector of predefinedSectors; track sector) {
              <label class="chip" [class.chip-selected]="isSelected('sectors', sector)">
                <input
                  type="checkbox"
                  [value]="sector"
                  (change)="toggleSelection('sectors', sector)"
                  style="display:none;"
                />
                {{ sector }}
              </label>
            }
          </div>
          @if (selectedSectors().length > 0) {
            <div class="selected-chips">
              @for (sector of selectedSectors(); track sector) {
                <span class="selected-chip">
                  {{ sector }}
                  <button type="button" class="chip-remove" (click)="toggleSelection('sectors', sector)">&times;</button>
                </span>
              }
            </div>
          }
        </div>

        @if (successMessage()) {
          <div class="card" style="text-align:center; color: var(--color-success); margin-bottom: 1rem;">
            {{ successMessage() }}
          </div>
        }

        @if (errorMessage()) {
          <div class="card" style="text-align:center; color: var(--color-danger); margin-bottom: 1rem;">
            {{ errorMessage() }}
          </div>
        }

        <button
          type="submit"
          class="btn btn-primary"
          [disabled]="saving()"
          style="width: 100%;"
        >
          @if (saving()) {
            <span class="spinner"></span>
          }
          Save Preferences
        </button>
      </form>
    }
  `,
  styles: [`
    .section-title {
      font-size: 0.9375rem;
      font-weight: 600;
      color: var(--color-text);
      margin-bottom: 0.25rem;
    }
    .section-desc {
      font-size: 0.8125rem;
      color: var(--color-text-secondary);
      margin-bottom: 0.75rem;
    }
    .chip-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      padding: 0.375rem 0.75rem;
      font-size: 0.8125rem;
      font-weight: 500;
      border: 1px solid var(--color-border);
      border-radius: 9999px;
      cursor: pointer;
      user-select: none;
      transition: all 0.15s ease;
      background: var(--color-card-bg);
    }
    .chip:hover {
      border-color: var(--color-primary);
    }
    .chip-selected {
      background: var(--color-primary-light);
      border-color: var(--color-primary);
      color: var(--color-primary);
    }
    .metro-chip {
      background: var(--color-card-bg);
      border-color: var(--color-success);
    }
    .metro-chip.chip-selected {
      background: rgba(34, 197, 94, 0.15);
      border-color: var(--color-success);
      color: var(--color-success);
    }
    .section-subtitle {
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--color-text-secondary);
      margin: 0.5rem 0;
    }
    .custom-input-row {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }
    .custom-input-row .form-input {
      flex: 1;
    }
    .selected-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .selected-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      padding: 0.25rem 0.625rem;
      font-size: 0.8125rem;
      font-weight: 500;
      background: var(--color-primary-light);
      color: var(--color-primary);
      border-radius: 9999px;
    }
    .chip-remove {
      background: none;
      border: none;
      font-size: 1.125rem;
      line-height: 1;
      cursor: pointer;
      color: var(--color-primary);
      padding: 0;
      font-weight: 700;
    }
  `],
})
export class PreferencesComponent implements OnInit {
  private prefsService = inject(PreferencesService);
  private fb = inject(FormBuilder);

  predefinedLocations = PREDEFINED_LOCATIONS;
  predefinedSectors = PREDEFINED_SECTORS;
  metroRegions = METRO_REGIONS;

  form = this.fb.nonNullable.group({});

  selectedLocations = signal<string[]>([]);
  selectedSectors = signal<string[]>([]);
  customLocation = signal('');
  loading = signal(true);
  saving = signal(false);
  successMessage = signal('');
  errorMessage = signal('');

  ngOnInit(): void {
    this.prefsService.get().subscribe({
      next: (prefs) => {
        this.selectedLocations.set(prefs.locations || []);
        this.selectedSectors.set(prefs.sectors || []);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
      },
    });
  }

  isSelected(type: 'locations' | 'sectors', value: string): boolean {
    if (type === 'locations') return this.selectedLocations().includes(value);
    return this.selectedSectors().includes(value);
  }

  toggleSelection(type: 'locations' | 'sectors', value: string): void {
    if (type === 'locations') {
      const current = this.selectedLocations();
      this.selectedLocations.set(
        current.includes(value) ? current.filter((l) => l !== value) : [...current, value],
      );
    } else {
      const current = this.selectedSectors();
      this.selectedSectors.set(
        current.includes(value) ? current.filter((s) => s !== value) : [...current, value],
      );
    }
  }

  addCustomLocation(): void {
    const loc = this.customLocation().trim();
    if (loc && !this.selectedLocations().includes(loc)) {
      this.selectedLocations.update((list) => [...list, loc]);
    }
    this.customLocation.set('');
  }

  onSubmit(): void {
    this.saving.set(true);
    this.successMessage.set('');
    this.errorMessage.set('');

    const prefs: UserPreferences = {
      locations: this.selectedLocations(),
      sectors: this.selectedSectors(),
    };

    this.prefsService.update(prefs).subscribe({
      next: () => {
        this.saving.set(false);
        this.successMessage.set('Preferences saved successfully!');
      },
      error: (err) => {
        this.saving.set(false);
        this.errorMessage.set(err?.error?.message || 'Failed to save preferences.');
      },
    });
  }
}
