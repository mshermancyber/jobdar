import { Component } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';

interface TabItem {
  path: string;
  label: string;
  icon: string;
}

@Component({
  selector: 'app-mobile-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './mobile-layout.component.html',
  styleUrls: ['./mobile-layout.component.scss'],
})
export class MobileLayoutComponent {
  tabs: TabItem[] = [
    {
      path: '/mobile/feed',
      label: 'Feed',
      icon: 'feed',
    },
    {
      path: '/mobile/applied',
      label: 'Applied',
      icon: 'applied',
    },
    {
      path: '/mobile/calendar',
      label: 'Calendar',
      icon: 'calendar',
    },
    {
      path: '/mobile/login',
      label: 'Profile',
      icon: 'profile',
    },
  ];
}
