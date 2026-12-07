'use client';

// "Quem vê": the four choices (plus "cada arquivo para um técnico" when sending files), each with its own "?".
import { useMemo, useState } from 'react';
import { Check, FolderTree, Globe2, Lock, Search, Split, UsersRound } from 'lucide-react';
import { HelpDot } from '@/components/modal-kit';
import type { LibraryAudience } from '@/lib/library/access';
import { initials, type Technician } from './kit';

export type AccessChoice = LibraryAudience | 'Each';
export type AccessValue = { audience: AccessChoice; sharedWith: string[] };

const OPTIONS: Array<{ value: AccessChoice; label: string; icon: typeof Globe2; help: string }> = [
  {
    value: 'Pasta',
    label: 'Igual à pasta',
    icon: FolderTree,
    help: 'Segue quem vê a pasta em que está. Se a pasta mudar, muda junto.\n\nExemplo: um holerite dentro da pasta "Nilson" fica só para o Nilson.',
  },
  {
    value: 'Global',
    label: 'Toda a equipe',
    icon: Globe2,
    help: 'Todos os técnicos veem e baixam.\n\nExemplo: manual de operação, tabela de cobertura.',
  },
  {
    value: 'Individual',
    label: 'Técnicos escolhidos',
    icon: UsersRound,
    help: 'Só os técnicos marcados veem. Os administradores sempre veem.\n\nExemplo: uma pasta para uma equipe, ou o kit de um técnico novo.',
  },
  {
    value: 'Administrativo',
    label: 'Só administradores',
    icon: Lock,
    help: 'Nenhum técnico vê.\n\nExemplo: contratos, auditoria, fechamento.',
  },
  {
    value: 'Each',
    label: 'Cada arquivo para um técnico',
    icon: Split,
    help: 'Cada arquivo vai só para o técnico escolhido ao lado dele. O sistema sugere pelo nome do arquivo.\n\nExemplo: os holerites do mês, um por técnico, num envio só.',
  },
];

export function AccessPicker({
  value,
  onChange,
  technicians,
  inheritLabel,
  allowEach = false,
}: {
  value: AccessValue;
  onChange: (value: AccessValue) => void;
  technicians: Technician[];
  /** What "Igual à pasta" means here today ("Toda a equipe", "Nilson e Lucas"). */
  inheritLabel: string;
  allowEach?: boolean;
}) {
  const [query, setQuery] = useState('');
  const active = useMemo(() => technicians.filter((technician) => technician.active || value.sharedWith.includes(technician.id)), [technicians, value.sharedWith]);
  const shown = useMemo(() => {
    const text = query.trim().toLocaleLowerCase('pt-BR');
    return text ? active.filter((technician) => `${technician.name} ${technician.qra ?? ''}`.toLocaleLowerCase('pt-BR').includes(text)) : active;
  }, [active, query]);
  const allChosen = active.length > 0 && active.every((technician) => value.sharedWith.includes(technician.id));

  function toggle(id: string) {
    const next = value.sharedWith.includes(id) ? value.sharedWith.filter((entry) => entry !== id) : [...value.sharedWith, id];
    onChange({ audience: 'Individual', sharedWith: next });
  }

  return (
    <div className="lb-access-picker">
      <div role="radiogroup" aria-label="Quem vê" className="lb-access-options">
        {OPTIONS.filter((option) => allowEach || option.value !== 'Each').map((option) => {
          const Icon = option.icon;
          const checked = value.audience === option.value;
          return (
            <div key={option.value} className={`lb-access-option${checked ? ' is-on' : ''}`}>
              <button type="button" className="lb-access-main" role="radio" aria-checked={checked} onClick={() => onChange({ audience: option.value, sharedWith: value.sharedWith })}>
                <span className="lb-access-icon">
                  <Icon size={17} />
                </span>
                <span className="lb-access-text">
                  <strong>{option.label}</strong>
                  {option.value === 'Pasta' ? <small>Hoje: {inheritLabel}</small> : null}
                </span>
              </button>
              <HelpDot text={option.help} label={option.label} />
            </div>
          );
        })}
      </div>

      {value.audience === 'Individual' ? (
        <div className="lb-people">
          <div className="lb-people-head">
            <label className="lb-search is-small">
              <Search size={15} aria-hidden="true" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar técnico" aria-label="Buscar técnico" />
            </label>
            <button
              type="button"
              className="lb-link"
              onClick={() => onChange({ audience: 'Individual', sharedWith: allChosen ? [] : active.map((technician) => technician.id) })}
            >
              {allChosen ? 'Limpar' : 'Marcar todos'}
            </button>
          </div>
          {active.length === 0 ? <p className="lb-quiet">Nenhum técnico ativo.</p> : null}
          <ul className="lb-people-list">
            {shown.map((technician) => {
              const on = value.sharedWith.includes(technician.id);
              return (
                <li key={technician.id}>
                  <button type="button" role="checkbox" aria-checked={on} className={on ? 'is-on' : ''} onClick={() => toggle(technician.id)}>
                    <span className="lb-face is-lg">{initials(technician.name)}</span>
                    <span className="lb-people-name">
                      {technician.name}
                      {technician.qra ? <small>{technician.qra}</small> : null}
                      {!technician.active ? <small>inativo</small> : null}
                    </span>
                    <span className="lb-check">{on ? <Check size={14} /> : null}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="lb-quiet">{value.sharedWith.length === 0 ? 'Marque ao menos um.' : `${value.sharedWith.length} marcado${value.sharedWith.length === 1 ? '' : 's'}`}</p>
        </div>
      ) : null}
    </div>
  );
}
