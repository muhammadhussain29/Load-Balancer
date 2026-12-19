'use client';

import React from 'react';
import { AlertTriangle, Trash2, X, Loader2 } from 'lucide-react';
import { RoutingRule } from '@/types/routing';

interface DeleteRuleDialogProps {
  isOpen: boolean;
  rule: RoutingRule | null;
  onClose: () => void;
  onConfirm: (ruleId: string) => Promise<void>;
  isDeleting: boolean;
}

export const DeleteRuleDialog: React.FC<DeleteRuleDialogProps> = ({
  isOpen,
  rule,
  onClose,
  onConfirm,
  isDeleting,
}) => {
  if (!isOpen || !rule) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div
        className="w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden animate-scale-up"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-800/40">
          <div className="flex items-center gap-3 text-rose-400">
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/20">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h3 id="delete-dialog-title" className="text-lg font-semibold text-white">
              Delete Routing Rule
            </h3>
          </div>
          <button
            onClick={onClose}
            disabled={isDeleting}
            className="text-slate-400 hover:text-slate-200 transition-colors p-1 rounded-lg hover:bg-slate-800"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-5 space-y-4">
          <p className="text-sm text-slate-300">
            Are you sure you want to permanently delete the rule{' '}
            <strong className="text-white font-medium">&ldquo;{rule.name}&rdquo;</strong>?
          </p>

          {/* Rule summary box */}
          <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2 text-xs">
            <div className="flex justify-between items-center text-slate-400">
              <span>Rule Type:</span>
              <span className="font-mono text-cyan-300 uppercase">{rule.type}</span>
            </div>
            <div className="flex justify-between items-center text-slate-400">
              <span>Target Group:</span>
              <span className="font-mono text-emerald-300">{rule.targetGroup}</span>
            </div>
            <div className="flex justify-between items-center text-slate-400">
              <span>Priority:</span>
              <span className="font-mono text-amber-300">#{rule.priority}</span>
            </div>
          </div>

          <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
            ⚠️ Traffic previously matching this rule will fall through to lower-priority rules or the{' '}
            <code className="text-amber-200">default</code> pool.
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-800 bg-slate-800/20">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(rule.id)}
            disabled={isDeleting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-rose-600 hover:bg-rose-500 active:bg-rose-700 rounded-xl shadow-lg shadow-rose-900/30 transition-all disabled:opacity-50 cursor-pointer"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                <span>Delete Rule</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeleteRuleDialog;
