import { describe, expect, it } from 'vitest';
import { cronToWindowsTaskArgs } from '../../electron/utils/windows-task-scheduler';

describe('cronToWindowsTaskArgs', () => {
  it('converts every minute', () => {
    expect(cronToWindowsTaskArgs('* * * * *')).toEqual(['/SC', 'MINUTE', '/MO', '1']);
  });

  it('converts every 30 minutes', () => {
    expect(cronToWindowsTaskArgs('*/30 * * * *')).toEqual(['/SC', 'MINUTE', '/MO', '30']);
  });

  it('converts weekday schedules', () => {
    expect(cronToWindowsTaskArgs('0 9 * * 1-5')).toEqual([
      '/SC',
      'WEEKLY',
      '/D',
      'MON,TUE,WED,THU,FRI',
      '/ST',
      '09:00',
    ]);
  });

  it('rejects unsupported month-specific cron', () => {
    expect(() => cronToWindowsTaskArgs('0 9 1 6 *')).toThrow(/month-specific/);
  });
});
