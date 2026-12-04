'use client';
import { useTranslation } from '@/lib/i18n/client';
import { GvdDialog } from './GvdDialog';

export function EddHelp({ onClose }: { onClose: () => void }) {
  const t = useTranslation();
  return (
    <GvdDialog title={t('Pomocník EDD')} onClose={onClose}>
      <div className="edd-help">
        <p>
          {t(
            'Denník zaznamenáva vykonané úkony. Plánované časy slúžia ako referencia a samy nevytvárajú zápis.',
          )}
        </p>
        <div className="edd-help-legend">
          <span className="edd-help-plan">{t('Plán: referencia')}</span>
          <span className="edd-help-recorded">{t('Zápis: uložený údaj')}</span>
          <span className="edd-help-draft">{t('Úprava: ešte neuložené')}</span>
          <span className="edd-help-locked">{t('Potvrdené: čas uzamknutý')}</span>
        </div>
        <section>
          <h3>{t('Denník a Plán vlakov')}</h3>
          <p>
            {t(
              'V Pláne vlakov sú vlaky bez prevádzkového zápisu. Do Denníka sa zaradia po ručnom zaradení, uložení úkonu, poznámky alebo pobytu, prípadne po spracovaní predvídaného odchodu, prijatia, hlásenia odchodu alebo odhlášky. Dosiahnutie plánovaného času nestačí.',
            )}
          </p>
          <p>
            {t(
              'Medzi zobrazeniami môžete prepínať priamo. Rozpracovaný zápis zostáva zachovaný v pôvodnom zobrazení. Uložený vlak sa z denníka nestratí.',
            )}
          </p>
        </section>
        <section>
          <h3>{t('Zápis do bunky')}</h3>
          <ol>
            <li>{t('Kliknite do bunky alebo na nej začnite písať. Zadajte 1803 alebo 18:03.')}</li>
            <li>
              {t(
                'Enter uloží údaj až po potvrdení serverom. Tab uloží a presunie kurzor; šípky presúvajú výber medzi bunkami.',
              )}
            </li>
            <li>
              {t(
                'Alt+T vloží aktuálny prevádzkový čas; Enter ho následne uloží. Dátum a dôvod opravy upravíte v lište pod tabuľkou.',
              )}
            </li>
            <li>
              {t(
                'Esc zruší úpravu a odznačí bunku. Kliknutie mimo bunky zruší zaostrenie; zmenený text sa neuloží ani nestratí.',
              )}
            </li>
          </ol>
          <p>
            {t(
              'Pri chybe zostáva text rozpísaný. Ak záznam zmenil niekto iný, poznačte si svoj návrh, zrušte úpravu a otvorte aktuálnu bunku znova.',
            )}
          </p>
        </section>
        <section>
          <h3>{t('Riadky P a O')}</h3>
          <p>
            {t(
              'P znamená príchod, O odchod. Zastavujúci vlak má dvojriadok; východiskový iba O a končiaci iba P. Pri prejazde je hore pr a dole čas prechodu. Ak vlak mimoriadne zastaví, zaznamenajte príchod a potom samostatný odchod.',
            )}
          </p>
        </section>
        <section>
          <h3>{t('Význam stĺpcov')}</h3>
          <p>
            {t(
              'Enter v bunke Predv. odchod na riadku O odošle hlásenie susednej dopravni. Tá ho potvrdí alebo odmietne priamo v EDD.',
            )}
          </p>
          <dl>
            <dt>{t('Predv. odchod')}</dt>
            <dd>{t('Ohlásený predvídaný odchod. Nie je to plánovaný čas z grafikonu.')}</dd>
            <dt>{t('Prijatie')}</dt>
            <dd>
              {t(
                'Prijatie je čas výslovného prijatia pri telefonickej výmene. Traťový súhlas nie je prijatím konkrétneho vlaku. Pri normálnom TZZ sa prijatie automaticky nevymýšľa.',
              )}
            </dd>
            <dt>{t('Odhláška')}</dt>
            <dd>
              {t(
                'RPB: po vykonanom uvoľnení zariadenia na pulte. AH: po automatickom uvoľnení. Telefonicky: výslovná správa s potvrdením úplného uvoľnenia oddielu. Samotný príchod vlaku nestačí.',
              )}
            </dd>
            <dt>{t('Odchod sus. stanice')}</dt>
            <dd>{t('Hlásený skutočný odchod z predchádzajúcej stanice.')}</dd>
            <dt>
              {t('Trať. koľ.')} / {t('Stan. koľ.')}
            </dt>
            <dd>
              {t(
                'Prevádzkové údaje zadáva výpravca. Plánovaná koľaj môže byť nápovedou, nie potvrdením.',
              )}
            </dd>
            <dt>{t('± min')}</dt>
            <dd>
              {t(
                'Kladná hodnota je meškanie, záporná náskok. Počíta sa zo zaznamenaného a plánovaného času.',
              )}
            </dd>
            <dt>{t('Odhláška')}</dt>
            <dd>{t('Záznam odhlášky je oddelený od príchodu. Sám neuvoľňuje oddiel na pulte.')}</dd>
          </dl>
        </section>
        <section>
          <h3>{t('Pobyt, posun a opravy')}</h3>
          <p>
            {t(
              'Pobyt sa začne automaticky po zápise príchodu a skončí zápisom odchodu. Odhad odchodu a meškanie sa menia s časom; skutočný odchod zostáva prázdny. Východiskový vlak bez potvrdenej prítomnosti nemá vymyslený príchod.',
            )}
          </p>
          <p>
            {t(
              'Do časovej bunky možno zadať +5 alebo -5 ako posun od plánu. Skontrolujte dátum, najmä pri polnoci. Tento posun nemení hodiny relácie.',
            )}
          </p>
          <p>
            {t(
              'Oprava uloženého času vyžaduje dôvod. Potvrdenie susednou stanicou uzamkne iba príslušný čas, nie ostatné údaje vlaku.',
            )}
          </p>
        </section>
        <section>
          <h3>{t('Poznámky a komunikácia')}</h3>
          <p>
            {t(
              'P označuje poznámku, N príčinu meškania, X oboje. Z označuje opravený záznam. Kliknutím do poznámky otvoríte príslušné okno.',
            )}
          </p>
          <p>
            {t(
              'Číslo vlaku otvorí informácie o vlaku. Kopírovať vloží číslo do schránky aj do prípravy dopravnej správy. Správy používajú existujúci rozhovor so stanicou.',
            )}
          </p>
          <p className="edd-help-warning">
            {t(
              'Ručný zápis neodosiela správu ani neovláda zabezpečovacie zariadenie. Príchod nie je odhláška; podmienky uvoľnenia oddielu overte a úkon na pulte vykonajte samostatne.',
            )}
          </p>
        </section>
      </div>
    </GvdDialog>
  );
}
