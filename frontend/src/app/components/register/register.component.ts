import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FormBuilder, Validators, ReactiveFormsModule, AbstractControl, ValidationErrors } from '@angular/forms';

import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <div class="auth-container">
      <div class="auth-card">
        <h1 class="auth-title">Create your account</h1>
        <p class="auth-subtitle">Join Jobdar to find your next role</p>

        <form [formGroup]="form" (ngSubmit)="onSubmit()">
          <div class="form-group">
            <label class="form-label" for="name">Full Name</label>
            <input
              id="name"
              type="text"
              class="form-input"
              formControlName="name"
              placeholder="John Doe"
              autocomplete="name"
            />
            @if (form.get('name')?.touched && form.get('name')?.errors?.['required']) {
              <div class="form-error">Name is required</div>
            }
          </div>

          <div class="form-group">
            <label class="form-label" for="email">Email</label>
            <input
              id="email"
              type="email"
              class="form-input"
              formControlName="email"
              placeholder="you@example.com"
              autocomplete="email"
            />
            @if (form.get('email')?.touched && form.get('email')?.errors?.['required']) {
              <div class="form-error">Email is required</div>
            }
            @if (form.get('email')?.touched && form.get('email')?.errors?.['email']) {
              <div class="form-error">Please enter a valid email</div>
            }
          </div>

          <div class="form-group">
            <label class="form-label" for="password">Password</label>
            <input
              id="password"
              type="password"
              class="form-input"
              formControlName="password"
              placeholder="Min. 8 characters"
              autocomplete="new-password"
            />
            @if (form.get('password')?.touched && form.get('password')?.errors?.['required']) {
              <div class="form-error">Password is required</div>
            }
            @if (form.get('password')?.touched && form.get('password')?.errors?.['minlength']) {
              <div class="form-error">Password must be at least 8 characters</div>
            }
          </div>

          <div class="form-group">
            <label class="form-label" for="confirmPassword">Confirm Password</label>
            <input
              id="confirmPassword"
              type="password"
              class="form-input"
              formControlName="confirmPassword"
              placeholder="Re-enter your password"
              autocomplete="new-password"
            />
            @if (form.get('confirmPassword')?.touched && form.get('confirmPassword')?.errors?.['required']) {
              <div class="form-error">Please confirm your password</div>
            }
            @if (form.get('confirmPassword')?.touched && form.hasError('mismatch')) {
              <div class="form-error">Passwords do not match</div>
            }
          </div>

          @if (errorMessage) {
            <div class="form-error" style="margin-bottom: 1rem;">{{ errorMessage }}</div>
          }

          <button
            type="submit"
            class="btn btn-primary"
            style="width: 100%;"
            [disabled]="form.invalid || loading"
          >
            @if (loading) {
              <span class="spinner"></span>
            }
            Create Account
          </button>
        </form>

        <p class="auth-footer">
          Already have an account?
          <a routerLink="/login">Sign in</a>
        </p>
      </div>
    </div>
  `,
  styles: [`
    .auth-container {
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: calc(100vh - 8rem);
      padding: 1rem;
    }
    .auth-card {
      background: var(--color-card-bg);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-lg);
      padding: 2.5rem;
      width: 100%;
      max-width: 420px;
    }
    .auth-title {
      font-size: 1.5rem;
      font-weight: 700;
      color: var(--color-text);
      margin-bottom: 0.25rem;
    }
    .auth-subtitle {
      color: var(--color-text-secondary);
      font-size: 0.9375rem;
      margin-bottom: 2rem;
    }
    .auth-footer {
      text-align: center;
      margin-top: 1.5rem;
      font-size: 0.875rem;
      color: var(--color-text-secondary);
    }
    @media (max-width: 640px) {
      .auth-card {
        padding: 1.5rem;
        box-shadow: var(--shadow-sm);
      }
    }
  `],
})
export class RegisterComponent {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);

  form = this.fb.nonNullable.group(
    {
      name: ['', [Validators.required]],
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: this.passwordsMatch },
  );

  loading = false;
  errorMessage = '';

  private passwordsMatch(control: AbstractControl): ValidationErrors | null {
    const pw = control.get('password')?.value;
    const cpw = control.get('confirmPassword')?.value;
    return pw && cpw && pw !== cpw ? { mismatch: true } : null;
  }

  onSubmit(): void {
    if (this.form.invalid) return;
    this.loading = true;
    this.errorMessage = '';

    const { name, email, password } = this.form.getRawValue();
    this.authService.register(name, email, password).subscribe({
      next: () => {
        this.loading = false;
        this.router.navigate(['/dashboard']);
      },
      error: (err) => {
        this.loading = false;
        this.errorMessage = err?.error?.message || 'Registration failed. Please try again.';
      },
    });
  }
}
