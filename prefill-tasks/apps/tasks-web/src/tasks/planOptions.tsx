import { toHM } from "./plan";


export const HALF_HOURS = (from: number, to: number) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => toHM(from + i * 30));

export const STARTS = HALF_HOURS(6 * 60, 22 * 60);

export const ENDS = HALF_HOURS(12 * 60, 23 * 60 + 30);

export const LUNCH_TIMES = HALF_HOURS(11 * 60, 15 * 60);

export const LUNCH_MINUTES = [15, 20, 30, 45, 60];

export const BREAK_MINUTES = [0, 5, 10, 15, 20];

export const roundUp30 = (min: number) => Math.ceil(min / 30) * 30;
