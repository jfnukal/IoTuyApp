// Před překladem funkcí zkopíruje z appky čisté soubory, podle kterých se
// hledají ceny. Upozornění na hlídané věci tak hledá PŘESNĚ jako cenovka
// a nevzniká třetí ručně udržovaná kopie. `src/sdilene/` není v gitu —
// needitovat, mění se originály v `src/api/`.
import { copyFileSync, mkdirSync } from 'node:fs';

const odkud = new URL('../src/api/', import.meta.url);
const kam = new URL('./src/sdilene/', import.meta.url);
mkdirSync(kam, { recursive: true });
for (const f of ['hlidane.ts', 'obchody.ts', 'priceMatching.ts', 'productDictionary.ts']) {
  copyFileSync(new URL(f, odkud), new URL(f, kam));
}
