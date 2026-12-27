import { mountPageMotion } from './xigua-art/page-motion.js?v=1';

if (document.querySelector('meta[name="progress-accounts"][content="1"]')) {
  mountPageMotion('.hosted-demo:not(:has([role="dialog"])) .hosted-demo-grid > .xg-null-rig');
}
