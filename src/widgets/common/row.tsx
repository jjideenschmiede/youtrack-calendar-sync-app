import React from 'react';

export const Row: React.FC<{label?: string; htmlFor?: string; help?: React.ReactNode; children: React.ReactNode}> = (
  {label, htmlFor, help, children}
) => (
  <>
    <label className="settings-label" htmlFor={htmlFor}>{label}</label>
    <div className="settings-control">
      {children}
      {help && <div className="settings-help">{help}</div>}
    </div>
  </>
);
