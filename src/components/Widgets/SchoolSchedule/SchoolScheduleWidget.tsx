// src/components/Widgets/SchoolSchedule/SchoolScheduleWidget.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { bakalariAPI, BakalariError } from '../../../api/bakalariAPI';
import { firestoreService } from '../../../services/firestoreService';
import type { TimetableDay } from '../../../types/index';
import './SchoolSchedule.css';
import { SchoolScheduleModal } from './SchoolScheduleModal';
import { isSummerBreak, volnoVeSkole } from './holidayMode';
import { bezVolnychKraju, datumDne, jePristiTyden, maPredmet } from './rozvrhLogika';
import HolidayOverlay from './HolidayOverlay';

const DAYS_OF_WEEK = [
  'Pondělí',
  'Úterý',
  'Středa',
  'Čtvrtek',
  'Pátek',
  'Sobota',
  'Neděle',
];

const SchoolScheduleWidget: React.FC = () => {
  const [selectedKid, setSelectedKid] = useState<'jarecek' | 'johanka'>(
    'johanka'
  );
  const [selectedDay, setSelectedDay] = useState(new Date().getDay() - 1); // Nastaví aktuální den v týdnu
  const [johankaSchedule, setJohankaSchedule] = useState<TimetableDay[]>([]);
  const [jarecekSchedule, setJarecekSchedule] = useState<TimetableDay[]>([]);
  const [nacteno, setNacteno] = useState({ johanka: false, jarecek: false });
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleSaveSchedule = async (newSchedule: TimetableDay[]) => {
    const puvodni = jarecekSchedule;
    try {
      const sortedSchedule = newSchedule.map((day) => ({
        ...day,
        lessons: day.lessons.sort((a, b) => {
          const timeA = parseInt(a.begintime.replace(':', ''), 10);
          const timeB = parseInt(b.begintime.replace(':', ''), 10);
          return timeA - timeB;
        }),
      }));

      // Ukázat hned: bez internetu se uložení potvrdí, až když se vrátí
      setJarecekSchedule(sortedSchedule); // Uložíme seřazenou verzi
      await firestoreService.saveSchedule('jarecek', sortedSchedule);
      setIsModalOpen(false);
    } catch (error) {
      console.error('Nepodařilo se uložit Jarečkův rozvrh:', error);
      setJarecekSchedule(puvodni);
      alert('Chyba: Rozvrh se nepodařilo uložit.');
    }
  };

  const handleRefresh = async () => {
    if (
      !window.confirm(
        'Chcete aktualizovat rozvrh z Bakalářů? Tato akce přepíše stávající data pro Johanku.'
      )
    ) {
      return;
    }
    setLoading(true);
    try {
      const freshData = await bakalariAPI.getTimetable(true);
      if (freshData && freshData.length > 0) {
        // Řazení už proběhlo uvnitř getTimetable(), není třeba ho dělat znovu
        await firestoreService.saveSchedule('johanka', freshData);
        setJohankaSchedule(freshData);
        setNacteno((n) => ({ ...n, johanka: true }));
        alert('Rozvrh pro Johanku byl úspěšně aktualizován.');
      } else {
        alert('Škola zatím rozvrh na toto období nezveřejnila. Zkus to znovu později.');
      }
    } catch (error) {
      console.error('Chyba při manuálním refresh:', error);
      alert(error instanceof BakalariError ? error.message : 'Došlo k chybě při aktualizaci.');
    } finally {
      setLoading(false);
    }
  };

  const fetchData = useCallback(async () => {
    setLoading(true);
    // Každý rozvrh zvlášť, ať výpadek jednoho nezahodí i druhý
    const [johanka, jarecek] = await Promise.allSettled([
      firestoreService.getSchedule('johanka'),
      firestoreService.getSchedule('jarecek'),
    ]);
    if (johanka.status === 'fulfilled') setJohankaSchedule(johanka.value);
    else console.error('Chyba při načítání dat pro widget:', johanka.reason);
    if (jarecek.status === 'fulfilled') setJarecekSchedule(jarecek.value);
    else console.error('Chyba při načítání dat pro widget:', jarecek.reason);
    setNacteno({
      johanka: johanka.status === 'fulfilled',
      jarecek: jarecek.status === 'fulfilled',
    });

    // Automaticky vybere aktuální den v týdnu, pokud je to možné (0 = Po, 4 = Pá)
    const currentDayIndex = new Date().getDay() - 1;
    if (currentDayIndex >= 0 && currentDayIndex < 5) {
      setSelectedDay(currentDayIndex);
    } else {
      setSelectedDay(0); // O víkendu zobrazí pondělí
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const getSubjectEmoji = (subject: string): string => {
    const emojiMap: { [key: string]: string } = {
      Matematika: '📐',
      'Český jazyk a literatura': '📖',
      Čeština: '📖',
      'Český jazyk': '📖',
      Angličtina: '🇬🇧',
      'Anglický jazyk': '🇬🇧',
      Fyzika: '⚡',
      Chemie: '🧪',
      Přírodopis: '🌿',
      Biologie: '🌿',
      Dějepis: '🏛️',
      Zeměpis: '🌍',
      Tělocvik: '⚽',
      'Tělesná výchova': '⚽',
      Informatika: '💻',
      Výtvarka: '🎨',
      'Výtvarná výchova': '🎨',
      'Hudební výchova': '🎵',
      Hudebka: '🎵',
      'Občanská výchova': '⚖️',
      Přestávka: '☕',
    };
    return emojiMap[subject] || '📚';
  };

  // 🏖️ Prázdninový režim — přes rozvrh sváteční nápis
  if (isSummerBreak()) {
    return (
      <div className="school-schedule-widget">
        <HolidayOverlay />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="school-schedule-widget">
        <div className="schedule-loading">Načítání rozvrhu...</div>
      </div>
    );
  }

  const currentTimetable =
    selectedKid === 'johanka' ? johankaSchedule : jarecekSchedule;

  // Zobrazení pro prázdný rozvrh
  if (currentTimetable.length === 0) {
    return (
      <div className="school-schedule-widget">
        {/* ZMĚNA: Refresh tlačítko je teď malé a v rohu */}
        {selectedKid === 'johanka' && (
          <button
            onClick={handleRefresh}
            className="schedule-refresh-btn"
            title="Aktualizovat z Bakalářů"
          >
            🔄
          </button>
        )}
        <div className="schedule-header">
          <div className="schedule-title">
            <span className="schedule-icon">🎒</span>
            <span>Školní rozvrh</span>
          </div>
          <div className="schedule-kids-tabs">
            <button
              className={`kid-tab ${selectedKid === 'jarecek' ? 'active' : ''}`}
              onClick={() => setSelectedKid('jarecek')}
            >
              Jareček
            </button>
            <button
              className={`kid-tab ${selectedKid === 'johanka' ? 'active' : ''}`}
              onClick={() => setSelectedKid('johanka')}
            >
              Johanka
            </button>
          </div>
        </div>
        <div className="schedule-error">
          {/* Nenačteno není totéž co prázdné: nabídnout tu „Nastavit rozvrh"
              by znamenalo přepsat ten pravý */}
          {!nacteno[selectedKid] ? (
            <div>
              <p>Rozvrh se nepodařilo načíst</p>
              <button className="setup-button" onClick={fetchData}>
                Zkusit znovu
              </button>
            </div>
          ) : selectedKid === 'jarecek' ? (
            <div>
              <p>Nastavte rozvrh pro Jarečka</p>
              <button
                className="setup-button"
                onClick={() => setIsModalOpen(true)}
              >
                ⚙️ Nastavit rozvrh
              </button>
            </div>
          ) : (
            'Rozvrh není k dispozici. Zkuste jej aktualizovat pomocí 🔄.'
          )}
        </div>
        {isModalOpen && (
          <SchoolScheduleModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            onSave={handleSaveSchedule}
            initialSchedule={jarecekSchedule}
          />
        )}
      </div>
    );
  }

  const today = currentTimetable[selectedDay];
  const lessons = today
    ? selectedKid === 'jarecek' ? bezVolnychKraju(today.lessons) : today.lessons
    : [];
  const volno =
    selectedDay >= 0 && selectedDay < 5
      ? volnoVeSkole(datumDne(selectedDay, jePristiTyden() ? 7 : 0))
      : null;

  // Plné zobrazení s daty
  return (
    <div className="school-schedule-widget">
      {/* ZMĚNA: Refresh tlačítko je teď malé a v rohu */}
      {selectedKid === 'johanka' && (
        <button
          onClick={handleRefresh}
          className="schedule-refresh-btn"
          title="Aktualizovat z Bakalářů"
        >
          🔄
        </button>
      )}
      <div className="schedule-header">
        {selectedKid === 'jarecek' && (
          <button
            className="edit-schedule-btn"
            onClick={() => setIsModalOpen(true)}
          >
            ✏️ Upravit rozvrh
          </button>
        )}
        <div className="schedule-title">
          <span className="schedule-icon">🎒</span>
          <span>Školní rozvrh</span>
        </div>
        <div className="schedule-kids-tabs">
          <button
            className={`kid-tab ${selectedKid === 'jarecek' ? 'active' : ''}`}
            onClick={() => setSelectedKid('jarecek')}
          >
            Jareček
          </button>
          <button
            className={`kid-tab ${selectedKid === 'johanka' ? 'active' : ''}`}
            onClick={() => setSelectedKid('johanka')}
          >
            Johanka
          </button>
        </div>
      </div>
      <div className="schedule-days-nav">
        {currentTimetable.map((day, index) => (
          <button
            key={index}
            className={`day-nav-btn ${selectedDay === index ? 'active' : ''}`}
            onClick={() => setSelectedDay(index)}
          >
            {/* ZMĚNA: Pokud chybí popisek dne, použijeme záložní pole */}
            {day.dayDescription ||
              DAYS_OF_WEEK[day.dayOfWeek - 1] ||
              `Den ${index + 1}`}
          </button>
        ))}
      </div>
      <div className="schedule-content">
        {today ? (
          <>
            <h3 className="schedule-day-title" key={selectedKid + '-title'}> {/* ⬅️ KLÍČ ZDE */}
              {today.dayDescription || DAYS_OF_WEEK[today.dayOfWeek - 1]}
            </h3>
            {volno && <div className="schedule-volno">{volno}</div>}
            <div className="lessons-list" key={selectedKid + '-list'}> {/* ⬅️ A KLÍČ ZDE */}
              {lessons.map((lesson, index) => (
                <div key={index} className="lesson-item">
                  <div className="lesson-time">{lesson.begintime}</div>
                  <div className="lesson-details">
                    <span className="lesson-emoji">
                      {maPredmet(lesson) && getSubjectEmoji(lesson.subjecttext)}
                    </span>
                    <span className="lesson-subject">{maPredmet(lesson) ? lesson.subjecttext : '--'}</span>
                  </div>
                  </div>
              ))}
            </div>
          </>
        ) : (
          <div className="schedule-error" key={selectedKid + '-error'}> {/* ⬅️ A TAKÉ ZDE */}
            Vyberte den
          </div>
        )}
      </div>
      {isModalOpen && (
        <SchoolScheduleModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          onSave={handleSaveSchedule}
          initialSchedule={jarecekSchedule}
        />
      )}
    </div>
  );
};

export default SchoolScheduleWidget;
