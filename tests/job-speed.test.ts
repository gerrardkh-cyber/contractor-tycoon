// Order 015 §3-5: the test speed-up, and the old ?fast=1 kept working.
//
// It changes no rule at all. All it does is decide how many seconds of game
// time one second of real time is worth, so everything measured in seconds -
// the stages, the fifteen-second correction, the completion date, the fee for
// being late, the defect window - moves together.

import { describe, it, expect } from 'vitest';
import { speedFrom } from '../src/ui/speed';
import { rules } from '../src/site';

describe('the test speed-up', () => {
  it('runs at real speed when nothing is asked for', () => {
    expect(speedFrom('')).toBe(1);
    expect(speedFrom('?')).toBe(1);
    expect(speedFrom('?lang=ko')).toBe(1);
  });

  it('runs N times over when ?speed=N is asked for', () => {
    expect(speedFrom('?speed=1')).toBe(1);
    expect(speedFrom('?speed=5')).toBe(5);
    expect(speedFrom('?speed=60')).toBe(60);
    expect(speedFrom('?lang=ko&speed=20')).toBe(20);
  });

  it('takes a speed between the whole numbers', () => {
    expect(speedFrom('?speed=2.5')).toBe(2.5);
  });

  it('keeps ?fast=1 meaning what it meant, which is ?speed=10', () => {
    expect(speedFrom('?fast=1')).toBe(rules.fast.multiplier);
    expect(rules.fast.multiplier).toBe(10);
    expect(speedFrom('?fast=1')).toBe(speedFrom('?speed=10'));
  });

  it('lets an explicit speed win over ?fast=1', () => {
    expect(speedFrom('?fast=1&speed=3')).toBe(3);
  });

  it('ignores anything that is not a speed', () => {
    expect(speedFrom('?speed=0')).toBe(1);
    expect(speedFrom('?speed=-4')).toBe(1);
    expect(speedFrom('?speed=abc')).toBe(1);
    expect(speedFrom('?speed=')).toBe(1);
    expect(speedFrom('?speed=Infinity')).toBe(1);
    expect(speedFrom('?fast=0')).toBe(1);
    expect(speedFrom('?fast=yes')).toBe(1);
  });
});
