'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Route,
  Plus,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  Layers,
  Info,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { routingService } from '@/lib/api/routingService';
import { RoutingRule, BackendGroup, RuleFormData } from '@/types/routing';
import { RuleTable } from '@/components/routing/RuleTable';
import { BackendGroupCards } from '@/components/routing/BackendGroupCards';
import { getErrorMessage } from '@/lib/errors';
import { AddEditRuleModal } from '@/components/routing/AddEditRuleModal';
import { DeleteRuleDialog } from '@/components/routing/DeleteRuleDialog';

export default function RoutingPage() {
  const [rules, setRules] = useState<RoutingRule[]>([]);
  const [groups, setGroups] = useState<BackendGroup[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingRule, setEditingRule] = useState<RoutingRule | null>(null);

  // Delete modal state
  const [isDeleteOpen, setIsDeleteOpen] = useState<boolean>(false);
  const [ruleToDelete, setRuleToDelete] = useState<RoutingRule | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Load routing rules and groups from API
  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const overview = await routingService.getRoutingOverview();
      setRules(overview.rules || []);
      setGroups(overview.backendGroups || []);
    } catch (err: unknown) {
      console.error('Failed to load routing data:', err);
      setError(
        getErrorMessage(err, 'Failed to connect to routing management API. Make sure load balancer is running.')
      );
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Initial load runs from a timer callback (not synchronously in the effect body)
  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  // Clear success notification after 4s
  useEffect(() => {
    if (successMsg) {
      const timer = setTimeout(() => setSuccessMsg(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [successMsg]);

  // Open modal for Create
  const handleOpenCreateModal = () => {
    setEditingRule(null);
    setIsModalOpen(true);
  };

  // Open modal for Edit
  const handleOpenEditModal = (rule: RoutingRule) => {
    setEditingRule(rule);
    setIsModalOpen(true);
  };

  // Open modal for Delete
  const handleOpenDeleteModal = (rule: RoutingRule) => {
    setRuleToDelete(rule);
    setIsDeleteOpen(true);
  };

  // Save rule (Create or Edit)
  const handleSaveRule = async (formData: RuleFormData): Promise<{ warnings?: string[] }> => {
    setError(null);
    try {
      let result;
      if (editingRule) {
        result = await routingService.updateRule(editingRule.id, formData);
        setSuccessMsg(`Rule "${formData.name}" updated successfully.`);
      } else {
        result = await routingService.createRule(formData);
        setSuccessMsg(`Rule "${formData.name}" created successfully.`);
      }
      setIsModalOpen(false);
      setEditingRule(null);
      await loadData(true);
      return { warnings: result?.warnings || [] };
    } catch (err: unknown) {
      console.error('Save rule error:', err);
      const msg = getErrorMessage(err, 'Failed to save routing rule. Check input values.');
      setError(msg);
      throw err;
    }
  };

  // Delete rule
  const handleConfirmDelete = async (ruleId: string) => {
    setIsDeleting(true);
    setError(null);
    try {
      await routingService.deleteRule(ruleId);
      setSuccessMsg('Rule deleted successfully.');
      setIsDeleteOpen(false);
      setRuleToDelete(null);
      await loadData(true);
    } catch (err: unknown) {
      console.error('Delete rule error:', err);
      setError(getErrorMessage(err, 'Failed to delete routing rule.'));
    } finally {
      setIsDeleting(false);
    }
  };

  // Toggle active / enabled state
  const handleToggleEnabled = async (rule: RoutingRule) => {
    try {
      await routingService.updateRule(rule.id, {
        enabled: !rule.enabled,
      });
      setSuccessMsg(`Rule "${rule.name}" is now ${!rule.enabled ? 'enabled' : 'disabled'}.`);
      await loadData(true);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to toggle rule state.'));
    }
  };

  // Priority reordering (Move Up / Down)
  const handleMovePriority = async (ruleIndex: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? ruleIndex - 1 : ruleIndex + 1;
    if (targetIndex < 0 || targetIndex >= rules.length) return;

    // Build new reordered ID list
    const reorderedRules = [...rules];
    const [movedRule] = reorderedRules.splice(ruleIndex, 1);
    reorderedRules.splice(targetIndex, 0, movedRule);

    const ruleIds = reorderedRules.map((r) => r.id);

    try {
      await routingService.reorderRules(ruleIds);
      setSuccessMsg('Rule priorities updated.');
      await loadData(true);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to reorder rules.'));
    }
  };

  // Statistics
  const totalRules = rules.length;
  const activeRules = rules.filter((r) => r.enabled).length;
  const affinityRules = rules.filter((r) => r.affinity?.enabled).length;

  return (
    <div className="space-y-8 animate-fade-in pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
              <Route className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-3">
                Application Routing & Session Affinity
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">
                Path, header, and host-based routing rules with priority ordering and HMAC-secured sticky sessions.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadData(true)}
            disabled={isLoading || isRefreshing}
            className="flex items-center gap-2 border-slate-700 bg-slate-900/60 hover:bg-slate-800 text-slate-300"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-cyan-400' : ''}`} />
            <span>Refresh</span>
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={handleOpenCreateModal}
            className="flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 active:bg-cyan-700 text-white shadow-lg shadow-cyan-900/30"
          >
            <Plus className="w-4 h-4" />
            <span>Add Rule</span>
          </Button>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-sm animate-slide-down">
          <AlertCircle className="w-5 h-5 flex-shrink-0 text-rose-400" />
          <div className="flex-1 font-medium">{error}</div>
          <button
            onClick={() => setError(null)}
            className="text-xs text-rose-400 hover:text-rose-200 underline font-mono"
          >
            Dismiss
          </button>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-sm animate-slide-down">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-400" />
          <div className="flex-1 font-medium">{successMsg}</div>
        </div>
      )}

      {/* KPI Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-slate-900/70 border-slate-800/80">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Total Rules</p>
              <h3 className="text-2xl font-bold text-white mt-1">{totalRules}</h3>
              <p className="text-xs text-slate-500 mt-1">Configured in engine</p>
            </div>
            <div className="p-3 bg-cyan-500/10 border border-cyan-500/20 rounded-xl text-cyan-400">
              <Route className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/70 border-slate-800/80">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Active Rules</p>
              <h3 className="text-2xl font-bold text-emerald-400 mt-1">{activeRules}</h3>
              <p className="text-xs text-slate-500 mt-1">
                {totalRules > 0 ? `${Math.round((activeRules / totalRules) * 100)}% active` : 'No rules'}
              </p>
            </div>
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/70 border-slate-800/80">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Backend Groups</p>
              <h3 className="text-2xl font-bold text-purple-400 mt-1">{groups.length}</h3>
              <p className="text-xs text-slate-500 mt-1">Target destinations</p>
            </div>
            <div className="p-3 bg-purple-500/10 border border-purple-500/20 rounded-xl text-purple-400">
              <Layers className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/70 border-slate-800/80">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">Sticky Sessions</p>
              <h3 className="text-2xl font-bold text-indigo-400 mt-1">{affinityRules}</h3>
              <p className="text-xs text-slate-500 mt-1">HMAC signed cookies</p>
            </div>
            <div className="p-3 bg-indigo-500/10 border border-indigo-500/20 rounded-xl text-indigo-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Backend Groups Topology */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-purple-400" />
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
              Target Backend Groups
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Rules route to groups; algorithms balance across healthy group nodes
          </span>
        </div>
        <BackendGroupCards groups={groups} />
      </div>

      {/* Architecture Info Callout */}
      <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex items-start gap-3.5 text-xs text-slate-300 leading-relaxed">
        <Info className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-slate-200">
            Layer 7 Routing Decision Pipeline & Security Guarantees:
          </div>
          <p className="text-slate-400">
            Rules are evaluated sequentially in ascending priority order (<code className="text-cyan-300 font-mono">#1</code> highest). The first matching rule determines the target group. If session affinity is active, the HMAC-SHA256 signed cookie (<code className="text-indigo-300 font-mono">LB_AFFINITY</code>) binds the client to their assigned node until expiration or failure. Tampered cookies are rejected with zero downtime fallback. Unmatched requests automatically route to the <code className="text-purple-300 font-mono">default</code> group.
          </p>
        </div>
      </div>

      {/* Routing Rules Table */}
      <RuleTable
        rules={rules}
        loading={isLoading}
        onToggleEnabled={handleToggleEnabled}
        onEdit={handleOpenEditModal}
        onDelete={handleOpenDeleteModal}
        onMovePriority={handleMovePriority}
      />

      {/* Add / Edit Modal */}
      <AddEditRuleModal
        key={isModalOpen ? editingRule?.id ?? "new" : "closed"}
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingRule(null);
        }}
        onSubmit={handleSaveRule}
        rule={editingRule}
        existingRules={rules}
        groups={groups}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteRuleDialog
        isOpen={isDeleteOpen}
        rule={ruleToDelete}
        onClose={() => {
          setIsDeleteOpen(false);
          setRuleToDelete(null);
        }}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
      />
    </div>
  );
}
