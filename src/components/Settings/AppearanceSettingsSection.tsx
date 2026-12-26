'use client'

import type { ThemeDefinition } from '@/app/types/Theme'
import { useSkin } from '../SkinContext'
import { useTheme } from '../ThemeContext'
import { MyThemes } from './MyThemes'
import { SettingsToggle } from './SettingsToggle'
import { SkinImageControls } from './SkinImageControls'
import { ThemePreviewCard } from './ThemePreviewCard'

const GROUPS: { title: string; has: (theme: ThemeDefinition) => boolean }[] = [
  { title: 'Light', has: t => !t.motion && t.mode === 'light' },
  { title: 'Dark', has: t => !t.motion && t.mode === 'dark' },
  { title: 'Animated — subtle', has: t => t.motion === 'subtle' },
  { title: 'Animated — lively', has: t => t.motion === 'lively' },
]

export function AppearanceSettingsSection() {
  const { themes, customThemes, previewing, themeId, syncWithSystem, setThemeId, setSyncWithSystem } = useTheme()
  const { skinId, setSkinId, skins, animated, setAnimated, fight, setFight } = useSkin()
  const baseThemeId = customThemes.find(t => t.id === themeId)?.base ?? themeId

  return (
    <div>
      <h3 className="text-sm font-semibold text-pm-text mb-2">Appearance</h3>

      {/* Skin: diferente de tema — muda a decoração por cima dos mesmos
          componentes, não só a cor. */}
      <p className="text-sm font-medium text-pm-text">Skin</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {skins.map(skin => (
          <button
            key={skin.id}
            type="button"
            aria-pressed={skinId === skin.id}
            onClick={() => setSkinId(skin.id)}
            className={`flex flex-col text-left rounded-md border p-2.5 cursor-pointer transition-colors ${
              skinId === skin.id ? 'border-pm-accent bg-pm-accent/10' : 'border-pm-border hover:bg-pm-hover'
            }`}
          >
            <div className="text-[12.5px] font-medium text-pm-text">{skin.name}</div>
            <div className="text-[11px] text-pm-text-muted mt-0.5">{skin.description}</div>
          </button>
        ))}
      </div>

      <p className="mt-4 text-sm font-medium text-pm-text">Background image</p>
      <SkinImageControls />

      <div className="mt-2">
        <SettingsToggle
          label="Background animation"
          description="Off keeps the background still. With an image, only the image shows."
          checked={animated}
          onChange={setAnimated}
        />
        {(skinId === 'gamer' || baseThemeId === 'gamer') && (
          <SettingsToggle
            label="Pixel fight"
            description="Off hides the Gamer fighters. The rest of the animation stays."
            checked={fight}
            onChange={setFight}
          />
        )}
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-pm-border pt-4">
        <p className="text-sm font-medium text-pm-text">Theme</p>
        <div className="flex items-center gap-4" role="radiogroup" aria-label="Theme selection">
          {[
            { label: 'Sync with system', value: true },
            { label: 'Manual', value: false },
          ].map(option => (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={syncWithSystem === option.value}
              onClick={() => setSyncWithSystem(option.value)}
              className="flex items-center gap-1.5 cursor-pointer"
            >
              <span
                className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                  syncWithSystem === option.value ? 'border-pm-accent' : 'border-pm-border'
                }`}
              >
                {syncWithSystem === option.value && <span className="w-1.5 h-1.5 rounded-full bg-pm-accent" />}
              </span>
              <span className="text-[12px] text-pm-text-secondary">{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      <MyThemes />

      {!previewing && GROUPS.map(group => (
        <section key={group.title} className="mt-3">
          <h4 className="text-[11.5px] font-medium text-pm-text-muted">{group.title}</h4>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {themes.filter(group.has).map(theme => (
              <ThemePreviewCard
                key={theme.id}
                theme={theme}
                selected={!syncWithSystem && themeId === theme.id}
                disabled={!theme.implemented || syncWithSystem}
                comingSoon={!theme.implemented}
                onSelect={() => setThemeId(theme.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
