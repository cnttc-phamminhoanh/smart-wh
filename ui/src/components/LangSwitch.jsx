import { LANGS, useI18n } from '../lib/i18n.jsx';

export default function LangSwitch({ className = '' }) {
  const { lang, setLang, t } = useI18n();

  return (
    <div
      className={`lang-switch${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={t('lang.label')}
    >
      {LANGS.map((item) => (
        <button
          key={item.code}
          type="button"
          data-active={item.code === lang}
          aria-pressed={item.code === lang}
          title={item.label}
          onClick={() => setLang(item.code)}
        >
          {item.short}
        </button>
      ))}
    </div>
  );
}
