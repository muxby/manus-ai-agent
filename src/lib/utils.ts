import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export async function ensureLogDir(_dir: string): Promise<void> {
  // Stub: logging directory initialization
}

export function writeLog(_file: string, _msg: string): void {
  // Stub: write to log file
}
