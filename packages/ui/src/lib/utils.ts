import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Joins class names. Of two Tailwind classes that conflict, the last one stays. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
