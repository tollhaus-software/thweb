import React, { useState } from 'react';
import { X, Shield, User as UserIcon, Key, Lock, Sliders } from 'lucide-react';
import { t } from '../../utils/i18n';
import type { SimulationInfo } from '../../context/AuthContext';

interface SimulatedRolesPermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  simulation?: SimulationInfo;
  effectivePermissions?: string[];
  onLeaveSimulation?: () => Promise<void> | void;
}

export const SimulatedRolesPermissionsModal: React.FC<SimulatedRolesPermissionsModalProps> = ({
  isOpen,
  onClose,
  simulation,
  effectivePermissions = [],
  onLeaveSimulation,
}) => {
  const [leaving, setLeaving] = useState(false);

  if (!isOpen || !simulation) return null;

  const roles = simulation.simulated_roles || [];
  const perms = effectivePermissions.length > 0
    ? effectivePermissions
    : simulation.simulated_permissions || [];

  const effectiveIdentityMode =
    simulation.identity_mode || (simulation.mode === 'user' ? 'target' : 'self');

  const handleLeave = async () => {
    if (!onLeaveSimulation) return;
    setLeaving(true);
    try {
      await onLeaveSimulation();
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="modal-overlay" data-testid="simulated-roles-modal-overlay">
      <div
        className="modal-container simulated-roles-modal"
        role="dialog"
        aria-modal="true"
        data-testid="simulated-roles-modal"
      >
        <div className="simulator-modal-header">
          <div className="simulator-modal-title">
            <Shield size={20} className="simulator-modal-icon" />
            <h2>{t('simulatedRolesAndPermissionsTitle')}</h2>
          </div>
          <button
            type="button"
            className="simulator-close-btn"
            onClick={onClose}
            aria-label={t('close')}
          >
            <X size={20} />
          </button>
        </div>

        <div className="simulated-roles-content">
          <div className="simulated-roles-section">
            <div className="simulated-roles-section-label">
              <Sliders size={15} />
              <span>{t('simulationModeLabel')}</span>
            </div>
            <div className="simulated-roles-user-box simulated-mode-box" data-testid="simulated-mode-display">
              <span>
                {simulation.mode === 'user' ? t('simulationModeUser') : t('simulationModeCustom')}
              </span>
              {simulation.read_only && (
                <span
                  className="simulation-badge simulation-badge-readonly"
                  data-testid="simulation-readonly-badge"
                >
                  {t('simulationReadOnlyBadge')}
                </span>
              )}
              {simulation.mode === 'user' && effectiveIdentityMode === 'self' && (
                <span
                  className="simulation-badge simulation-badge-identity"
                  data-testid="simulation-identity-badge"
                >
                  {t('simulationOwnIdentityBadge')}
                </span>
              )}
              {effectiveIdentityMode === 'none' && (
                <span
                  className="simulation-badge simulation-badge-identity"
                  data-testid="simulation-identity-badge"
                >
                  {t('simulationAnonymousBadge')}
                </span>
              )}
            </div>
          </div>

          {simulation.mode === 'user' && simulation.simulated_user && (
            <div className="simulated-roles-section">
              <div className="simulated-roles-section-label">
                <UserIcon size={15} />
                <span>{t('simulatedUser')}</span>
              </div>
              <div className="simulated-roles-user-box" data-testid="simulated-user-display">
                {simulation.simulated_user}
              </div>
            </div>
          )}

          <div className="simulated-roles-section">
            <div className="simulated-roles-section-label">
              <UserIcon size={15} />
              <span>{t('simulationIdentitySection')}</span>
            </div>
            <div className="simulated-roles-user-box" data-testid="simulated-identity-display">
              {effectiveIdentityMode === 'target'
                ? `${t('simulationIdentityTargetTitle')}${simulation.simulated_user ? ` (${simulation.simulated_user})` : ''}`
                : effectiveIdentityMode === 'none'
                ? t('simulationIdentityNoneTitle')
                : `${t('simulationIdentitySelfTitle')} (${simulation.original_email})`}
            </div>
          </div>

          <div className="simulated-roles-section">
            <div className="simulated-roles-section-label">
              <Lock size={15} />
              <span>{t('simulationAccessMode')}</span>
            </div>
            <div
              className={`simulated-roles-user-box ${simulation.read_only ? 'simulated-access-readonly' : ''}`}
              data-testid="simulated-access-mode-display"
            >
              {simulation.read_only ? t('simulationAccessReadOnly') : t('simulationAccessReadWrite')}
            </div>
          </div>

          <div className="simulated-roles-section">
            <div className="simulated-roles-section-label">
              <Shield size={15} />
              <span>{t('simulatedRoles')}</span>
            </div>
            <div className="simulated-roles-badges" data-testid="simulated-roles-list">
              {roles.length === 0 ? (
                <span className="simulated-roles-empty">{t('noRoles')}</span>
              ) : (
                roles.map((r) => (
                  <span key={r} className="simulated-role-badge">
                    {r}
                  </span>
                ))
              )}
            </div>
          </div>

          <div className="simulated-roles-section">
            <div className="simulated-roles-section-label">
              <Key size={15} />
              <span>{t('simulatedPermissions')}</span>
            </div>
            <div className="simulated-perms-container" data-testid="simulated-permissions-list">
              {perms.length === 0 ? (
                <span className="simulated-roles-empty">Keine Berechtigungen</span>
              ) : (
                perms.map((p) => (
                  <span key={p} className="simulator-perm-tag">
                    {p}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="simulator-actions">
          {onLeaveSimulation && (
            <button
              type="button"
              className="simulation-leave-button simulation-modal-leave-btn"
              data-testid="leave-simulation-button"
              onClick={handleLeave}
              disabled={leaving}
            >
              {t('leaveSimulation')}
            </button>
          )}
          <button
            type="button"
            className="cancel-btn"
            data-testid="close-simulated-roles-modal"
            onClick={onClose}
            disabled={leaving}
          >
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};
