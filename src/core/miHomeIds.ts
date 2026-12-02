export const MI_HOME_CALLBACK = 'progress_mihome';
export const MI_HOME_COMPONENT = 'dev.progress.mi-home';
export const MI_HOME_PROVIDER = 'home-assistant';

// Cloud server codes used by Xiaomi's Home Assistant device registry.
export const MI_HOME_REGIONS = {
  cn: '中国大陆',
  de: '欧洲',
  i2: '印度',
  ru: '俄罗斯',
  sg: '新加坡',
  us: '美国',
  all: '全部地区（含未标注）',
} as const;
export type MiHomeRegion = keyof typeof MI_HOME_REGIONS;
export const DEFAULT_MI_HOME_REGION: MiHomeRegion = 'cn';
