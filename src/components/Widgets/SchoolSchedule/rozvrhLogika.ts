// src/components/Widgets/SchoolSchedule/rozvrhLogika.ts
// Čistá logika společná pro oba widgety rozvrhu.
import type { TimetableLesson } from '../../../types/index';

/** Datum dne v AKTUÁLNÍM týdnu (Po=0 … Pá=4) jako RRRR-MM-DD, posunuté o `posunDni`. */
export const datumDne = (dayIndex: number, posunDni = 0): string => {
  const den = new Date();
  den.setDate(den.getDate() - ((den.getDay() + 6) % 7) + dayIndex + posunDni);
  const mm = String(den.getMonth() + 1).padStart(2, '0');
  const dd = String(den.getDate()).padStart(2, '0');
  return `${den.getFullYear()}-${mm}-${dd}`;
};

/** O víkendu a v pátek od `odHodiny` se už ukazuje pondělí PŘÍŠTÍHO týdne. */
export const jePristiTyden = (odHodiny = 24): boolean => {
  const now = new Date();
  const den = now.getDay(); // 0=Ne, 1=Po ... 6=So
  return den === 0 || den === 6 || (den === 5 && now.getHours() >= odHodiny);
};

/** Má hodina vyplněný předmět? Volná políčka jsou v rozvrhu uložená s prázdným. */
export const maPredmet = (lesson: TimetableLesson | null | undefined): boolean =>
  !!lesson?.subjecttext?.trim();

/** Vynechá volné hodiny na začátku a na konci dne, díra uprostřed zůstává. */
export const bezVolnychKraju = (lessons: TimetableLesson[]): TimetableLesson[] => {
  const prvni = lessons.findIndex(maPredmet);
  if (prvni < 0) return [];
  let posledni = lessons.length - 1;
  while (!maPredmet(lessons[posledni])) posledni--;
  return lessons.slice(prvni, posledni + 1);
};
