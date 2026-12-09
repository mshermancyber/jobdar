import { Component, inject, signal, HostListener } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav class="navbar">
      <div class="navbar-inner">
        <a routerLink="/dashboard" class="navbar-brand" (click)="closeMenu()">Jobdar</a>

        <button class="hamburger" (click)="toggleMenu()" [attr.aria-label]="menuOpen() ? 'Close menu' : 'Open menu'">
          @if (!menuOpen()) {
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          } @else {
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          }
        </button>

        <div class="nav-links" [class.nav-open]="menuOpen()">
          <a routerLink="/dashboard" routerLinkActive="active" [routerLinkActiveOptions]="{exact:true}" (click)="closeMenu()">Dashboard</a>
          <a routerLink="/resume" routerLinkActive="active" (click)="closeMenu()">Resume</a>
          <a routerLink="/saved" routerLinkActive="active" (click)="closeMenu()">Saved</a>
          <a routerLink="/profile" routerLinkActive="active" (click)="closeMenu()">Profile</a>
          <a routerLink="/preferences" routerLinkActive="active" (click)="closeMenu()">Preferences</a>
          <a routerLink="/applied" routerLinkActive="active" (click)="closeMenu()">Applied</a>
          <a routerLink="/automation" routerLinkActive="active" (click)="closeMenu()">Auto-Apply</a>

          <button class="theme-toggle" (click)="toggleTheme()" [attr.aria-label]="isDark() ? 'Switch to light mode' : 'Switch to dark mode'">
            @if (isDark()) {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
              </svg>
            } @else {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
              </svg>
            }
          </button>
          <button class="nav-logout" (click)="logout()">Logout</button>
        </div>
      </div>
    </nav>

    <!-- Mobile overlay -->
    @if (menuOpen()) {
      <div class="nav-overlay" (click)="closeMenu()"></div>
    }
  `,
  styles: [`
    .navbar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 100;
      background: var(--color-card-bg);
      border-bottom: 1px solid var(--color-border);
      height: 3.5rem;
    }
    .navbar-inner {
      max-width: var(--max-width);
      margin: 0 auto;
      padding: 0 1rem;
      display: flex;
      align-items: center;
      height: 100%;
      gap: 1.5rem;
    }
    .navbar-brand {
      font-size: 1.25rem;
      font-weight: 700;
      color: var(--color-primary);
      text-decoration: none;
      letter-spacing: -0.025em;
      flex-shrink: 0;
    }
    .navbar-brand:hover {
      text-decoration: none;
    }

    .nav-links {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      flex: 1;
    }
    .nav-links a {
      padding: 0.375rem 0.75rem;
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--color-text-secondary);
      border-radius: var(--radius);
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .nav-links a:hover {
      color: var(--color-text);
      background: var(--color-bg);
      text-decoration: none;
    }
    .nav-links a.active {
      color: var(--color-primary);
      background: var(--color-primary-light);
    }

    .nav-logout {
      margin-left: auto;
      padding: 0.375rem 0.875rem;
      font-size: 0.8125rem;
      font-weight: 500;
      color: var(--color-text-secondary);
      background: none;
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .nav-logout:hover {
      color: var(--color-danger);
      border-color: var(--color-danger);
    }

    .theme-toggle {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 2rem;
      height: 2rem;
      background: none;
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      color: var(--color-text-secondary);
      cursor: pointer;
      transition: all 0.15s ease;
      margin-left: auto;
      flex-shrink: 0;
    }
    .theme-toggle:hover {
      color: var(--color-warning);
      border-color: var(--color-warning);
    }

    .hamburger {
      display: none;
      background: none;
      border: none;
      color: var(--color-text);
      padding: 0.25rem;
      cursor: pointer;
    }

    .nav-overlay {
      display: none;
    }

    @media (max-width: 768px) {
      .hamburger {
        display: flex;
        margin-left: auto;
      }
      .nav-links {
        display: none;
        position: fixed;
        top: 3.5rem;
        left: 0;
        right: 0;
        background: var(--color-card-bg);
        border-bottom: 1px solid var(--color-border);
        flex-direction: column;
        padding: 0.75rem 1rem;
        gap: 0.25rem;
        box-shadow: var(--shadow-lg);
      }
      .nav-links.nav-open {
        display: flex;
      }
      .nav-links a,
      .nav-logout,
      .theme-toggle {
        width: 100%;
        padding: 0.625rem 0.75rem;
      }
      .nav-logout,
      .theme-toggle {
        margin-left: 0;
        text-align: left;
      }
      .theme-toggle {
        width: auto;
        align-self: flex-start;
      }
      .nav-overlay {
        display: block;
        position: fixed;
        inset: 0;
        top: 3.5rem;
        background: rgba(0,0,0,0.3);
        z-index: 99;
      }
      .navbar-inner {
        padding: 0 0.75rem;
      }
    }
  `],
})
export class NavbarComponent {
  private authService = inject(AuthService);

  menuOpen = signal(false);
  isDark = signal(true);

  constructor() {
    const saved = localStorage.getItem('jobdar-theme');
    const dark = saved ? saved === 'dark' : true;
    this.isDark.set(dark);
    this.applyTheme(dark);
  }

  toggleMenu(): void {
    this.menuOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  toggleTheme(): void {
    const dark = !this.isDark();
    this.isDark.set(dark);
    this.applyTheme(dark);
    localStorage.setItem('jobdar-theme', dark ? 'dark' : 'light');
  }

  private applyTheme(dark: boolean): void {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }

  logout(): void {
    this.closeMenu();
    this.authService.logout();
  }
}
