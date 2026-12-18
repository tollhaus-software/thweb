import React, { useEffect } from 'react';
import { UtensilsCrossed, ArrowRight } from 'lucide-react';
import { t } from '../../utils/i18n';
import './TaskAllergensNavModal.css';

export interface TaskAllergensNavModalProps {
  isOpen: boolean;
  taskTitle: string;
  onNavigate: () => void;
  onClose: () => void;
  embedded?: boolean;
}

export const TaskAllergensNavModal: React.FC<TaskAllergensNavModalProps> = ({
  isOpen,
  taskTitle,
  onNavigate,
  onClose,
  embedded = false,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="task-allergens-nav-modal-overlay"
      data-testid="task-allergens-nav-modal-overlay"
      onClick={onClose}
    >
      <div
        className={`task-allergens-nav-modal-container ${embedded ? 'embedded' : ''}`}
        data-testid="task-allergens-nav-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-allergens-nav-modal-title"
      >
        <div className="task-allergens-nav-modal-header">
          <div className="task-allergens-nav-modal-icon-wrap">
            <UtensilsCrossed size={embedded ? 20 : 26} className="task-allergens-nav-modal-icon" />
          </div>
          <h2
            id="task-allergens-nav-modal-title"
            className="task-allergens-nav-modal-title"
            data-testid="task-allergens-nav-modal-title"
          >
            {taskTitle}
          </h2>
        </div>

        <p className="task-allergens-nav-modal-body" data-testid="task-allergens-nav-modal-body">
          {t('goToAllergensHint')}
        </p>

        <div className="task-allergens-nav-modal-actions">
          <button
            type="button"
            className="task-allergens-nav-modal-btn task-allergens-nav-modal-btn-cancel"
            data-testid="task-allergens-nav-cancel-btn"
            onClick={onClose}
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            className="task-allergens-nav-modal-btn task-allergens-nav-modal-btn-confirm"
            data-testid="task-allergens-nav-confirm-btn"
            onClick={onNavigate}
            autoFocus
          >
            <ArrowRight size={embedded ? 16 : 20} />
            <span>{t('goToAllergens')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
