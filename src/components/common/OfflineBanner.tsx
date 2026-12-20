import React from 'react';

/**
 * Deliberately avoids navigator.onLine: browsers can report offline while the
 * device still has working internet, so that signal must not be presented as
 * a confirmed GigLink/Firebase outage.
 */
export const OfflineBanner: React.FC = () => null;
