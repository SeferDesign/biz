import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// Whole cents the way a person rounds them (16.665 is 16.67); Math.round of a float product gives 16.66.
export function roundMoney(value) {
  return Math.round(Number((Number(value) * 100).toPrecision(12))) / 100;
}
