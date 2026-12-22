import React from 'react';
import type { CalendarEventData, FamilyMember } from '../../../types/index';
import { useCalendar } from './CalendarProvider';
import { casVeDni, jeVMrizce } from '../../../utils/recurrenceUtils';

interface WeekViewProps {
  currentDate: Date;
  // events je pryč
  onDateClick: (date: Date) => void;
  onEventClick: (event: CalendarEventData) => void;
  familyMembers: FamilyMember[];
}

const WeekView: React.FC<WeekViewProps> = ({
  currentDate,
  onDateClick,
  onEventClick,
  familyMembers,
}) => {
  const { isToday, getEventsByDate } = useCalendar();

  // Získej dny týdnu (pondělí - neděle)
  const getWeekDays = () => {
    const startOfWeek = new Date(currentDate);
    const dayOfWeek = startOfWeek.getDay();
    const diff = dayOfWeek === 0 ? -6 : 1 - dayOfWeek; // Pondělí jako první den
    startOfWeek.setDate(startOfWeek.getDate() + diff);

    const weekDays: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(startOfWeek);
      day.setDate(startOfWeek.getDate() + i);
      weekDays.push(day);
    }

    return weekDays;
  };

  // Získej hodiny pro zobrazení (6:00 - 23:00)
  const getHours = () => {
    const hours: string[] = [];
    for (let hour = 6; hour <= 23; hour++) {
      hours.push(`${hour.toString().padStart(2, '0')}:00`);
    }
    return hours;
  };

  const weekDays = getWeekDays();
  const hours = getHours();

  // Získej události pro hodinu
  const getEventsForHour = (date: Date, hour: string) => {
    const dayEvents = getEventsByDate(date);
    return dayEvents.filter(
      (event) => casVeDni(event, date).split(':')[0] === hour.split(':')[0]
    );
  };

  // Celodenní, bez času, před 6:00 a další dny vícedenních
  const allDayByDay = weekDays.map((day) =>
    getEventsByDate(day).filter((event) => !jeVMrizce(casVeDni(event, day)))
  );

  // Renderuj událost
  const renderEvent = (event: CalendarEventData, date: Date) => {
    const member = familyMembers.find((m) => m.id === event.familyMemberId);
    const color = member ? member.color : event.color || '#667eea';

    return (
      <div
        key={event.id}
        className="week-event"
        style={{
          background: color,
          color: 'white',
        }}
        onClick={(e) => {
          e.stopPropagation();
          onEventClick(event);
        }}
        title={`${event.title}${
          event.description ? `\n${event.description}` : ''
        }`}
      >
        {casVeDni(event, date) && (
          <div className="event-time">{event.time}</div>
        )}
        <div className="event-title">{event.title}</div>
      </div>
    );
  };

  return (
    <div className="week-view">
      {/* Hlavička s dny */}
      <div className="week-header">
        <div className="time-column"></div>
        {weekDays.map((day) => (
          <div
            key={day.toISOString()}
            className={`week-day-header ${isToday(day) ? 'today' : ''}`}
            onClick={() => onDateClick(day)}
          >
            <div className="week-day-name">
              {day.toLocaleDateString('cs-CZ', { weekday: 'short' })}
            </div>
            <div className="week-day-number">{day.getDate()}</div>
          </div>
        ))}
      </div>

      {/* Mřížka s hodinami */}
      <div className="week-grid">
        {allDayByDay.some((dayEvents) => dayEvents.length > 0) && (
          <>
            <div className="hour-label">celý den</div>
            {weekDays.map((day, i) => (
              <div
                key={`${day.toISOString()}-cely-den`}
                className="hour-slot"
                onClick={() => onDateClick(day)}
              >
                {allDayByDay[i].map((event) => renderEvent(event, day))}
              </div>
            ))}
          </>
        )}
        {hours.map((hour) => (
          <React.Fragment key={hour}>
            <div className="hour-label">{hour}</div>
            {weekDays.map((day) => {
              const hourEvents = getEventsForHour(day, hour);
              return (
                <div
                  key={`${day.toISOString()}-${hour}`}
                  className="hour-slot"
                  onClick={() => onDateClick(day)}
                >
                  {hourEvents.map((event) => renderEvent(event, day))}
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

export default WeekView;
