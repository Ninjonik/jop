import { useTranslation } from '@/lib/i18n/client';
import { AeroIcon, type AeroIconName } from '../ui/AeroIcon';

export const isGeneralDisModule = (id: string) =>
  ['settings', 'shifts', 'staff', 'docs', 'gvd', 'preparation'].includes(id);

/** Every visible station/session module belongs in the menu without a second allowlist. */
export function DisModuleButtons<T extends string>({
  tabs,
  general,
  journalAlerts = 0,
  activeTab,
  hasPlace,
  toolOpen,
  onSelect,
}: {
  tabs: { id: T; title: string; icon: AeroIconName; visible?: boolean }[];
  general: boolean;
  journalAlerts?: number;
  activeTab: T;
  hasPlace: boolean;
  toolOpen: boolean;
  onSelect: (id: T) => void;
}) {
  const t = useTranslation();
  return tabs
    .filter((tab) => tab.visible !== false && isGeneralDisModule(tab.id) === general)
    .map((tab) => (
      <button
        key={tab.id}
        className={`menu-btn ${tab.id === 'edd' && journalAlerts > 0 ? 'edd-unread' : ''} ${activeTab === tab.id && !toolOpen ? 'font-bold underline' : ''}`}
        disabled={!hasPlace && !['preparation', 'settings'].includes(tab.id)}
        onClick={() => onSelect(tab.id)}
      >
        <AeroIcon name={tab.icon} /> {t(tab.title)}
        {tab.id === 'edd' && journalAlerts > 0 && (
          <span className="edd-unread-count" aria-live="polite">
            {journalAlerts}
          </span>
        )}
      </button>
    ));
}
