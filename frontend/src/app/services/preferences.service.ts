import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface UserPreferences {
  locations: string[];
  sectors: string[];
}

@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/preferences`;

  get(): Observable<UserPreferences> {
    return this.http.get<any>(this.baseUrl).pipe(
      map((res) => ({
        locations: res?.preferences?.locations ?? [],
        sectors: res?.preferences?.sectors ?? [],
      }))
    );
  }

  update(prefs: UserPreferences): Observable<UserPreferences> {
    return this.http.put<any>(this.baseUrl, {
      locations_json: prefs.locations,
      sectors_json: prefs.sectors,
    }).pipe(
      map((res) => ({
        locations: res?.preferences?.locations ?? [],
        sectors: res?.preferences?.sectors ?? [],
      }))
    );
  }
}
