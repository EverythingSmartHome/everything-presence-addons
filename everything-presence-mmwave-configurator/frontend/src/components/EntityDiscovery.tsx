import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { EntityMappings } from '../api/types';
import {
  discoverEntities,
  getDeviceEntities,
  DiscoveryResult,
  EntityMatchResult,
  EntityRegistryEntry,
  groupMatchResultsByCategory,
  getTemplateKeyLabel,
} from '../api/entityDiscovery';
import { saveDeviceMapping, getDeviceMapping, DeviceMapping } from '../api/deviceMappings';
import { useDeviceMappings } from '../contexts/DeviceMappingsContext';
import { ServiceMappingSelector } from './ServiceMappingSelector';
import { validateMappings } from '../api/entityDiscovery';
import { buildResyncOverrides, countManualOverrides } from '../utils/seedManualOverrides';
import { applyOverridesToFlatMappings, applyOverridesToNestedMappings } from '../utils/manualOverrideMapping';

interface EntityDiscoveryProps {
  deviceId: string;
  profileId: string;
  deviceName: string;
  onComplete: (mappings: EntityMappings, savedMapping: DeviceMapping) => void;
  onCancel: () => void;
  onBack?: () => void;
}

type DiscoveryStatus = 'loading' | 'success' | 'partial' | 'error';

const unmatchedPolygonSlotMessage = (slots: string[]): string =>
  `These polygon slots couldn't be matched to an entity: ${slots.join(', ')}. ` +
  'The entity may have been renamed, or removed from this device in Home Assistant. ' +
  'Pick the right entity for each slot here, or check the device page in Home Assistant and re-sync. ' +
  "Zones drawn in these slots can't be saved until they're mapped.";

export const EntityDiscovery: React.FC<EntityDiscoveryProps> = ({
  deviceId,
  profileId,
  deviceName,
  onComplete,
  onCancel,
  onBack,
}) => {
  const { getMapping, refreshMapping } = useDeviceMappings();
  const [existingMapping, setExistingMapping] = useState<DeviceMapping | null>(null);
  const [status, setStatus] = useState<DiscoveryStatus>('loading');
  const [saving, setSaving] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<DiscoveryResult | null>(null);
  const [discoveredServices, setDiscoveredServices] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string | null>(null);
  const [manualOverrides, setManualOverrides] = useState<Record<string, string>>({});
  // Mirror of manualOverrides so runDiscovery can keep in-session choices without a stale closure
  const manualOverridesRef = useRef<Record<string, string>>({});
  manualOverridesRef.current = manualOverrides;
  const [showClearManualConfirm, setShowClearManualConfirm] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [allEntities, setAllEntities] = useState<EntityRegistryEntry[]>([]);
  const entityById = useMemo(() => {
    return new Map(allEntities.map((entity) => [entity.entity_id, entity]));
  }, [allEntities]);

  // Load existing device mapping to preserve user overrides during re-sync
  useEffect(() => {
    const loadExistingMapping = async () => {
      try {
        const mapping = await getMapping(deviceId);
        setExistingMapping(mapping);
      } catch {
        setExistingMapping(null);
      }
    };
    loadExistingMapping();
  }, [deviceId, getMapping]);

  const runDiscovery = useCallback(async (options?: { clearManual?: boolean }) => {
    const clearManual = options?.clearManual === true;
    // Snapshot in-session selections before re-syncing so a re-sync never discards them.
    // Only the explicit "clear manual mappings" action resets them.
    const sessionOverrides = clearManual ? {} : { ...manualOverridesRef.current };

    setStatus('loading');
    setError(null);
    setValidationErrors(null);
    if (clearManual) {
      setManualOverrides({});
    }
    setDiscoveredServices({});

    // Fetch the stored mapping directly (bypassing the context cache, whose getMapping identity
    // changes on every cache update and would re-trigger discovery if used as a dependency).
    const existingPromise: Promise<DeviceMapping | null> = getDeviceMapping(deviceId).catch(() => null);

    try {
      const result = await discoverEntities(deviceId, profileId);
      // Awaited here (not read from state) so the first run after mount sees the stored mapping.
      const existing = await existingPromise;
      setExistingMapping(existing);
      setDiscoveryResult(result);
      setAllEntities(result.deviceEntities);
      setDiscoveredServices(result.serviceMappings ?? {});

      const conflictCount = result.results.filter((r) => r.matchConfidence === 'conflict').length;

      if (result.allMatched) {
        setStatus(conflictCount > 0 ? 'partial' : 'success');
      } else {
        setStatus('partial');
        // Auto-expand groups with unmatched entities
        const groups = groupMatchResultsByCategory(result.results);
        const groupsWithUnmatched = new Set<string>();
        for (const [groupName, results] of Object.entries(groups)) {
          if (results.some((r) => !r.matchedEntityId && !r.isOptional)) {
            groupsWithUnmatched.add(groupName);
          }
        }
        setExpandedGroups(groupsWithUnmatched);
      }

      // Keep manual mappings across re-sync: saved choices from the stored mapping plus any
      // selections made in this dialog session. Clearing them is an explicit, confirmed action.
      setManualOverrides(
        buildResyncOverrides(
          result.results,
          existing?.mappings,
          sessionOverrides,
          result.deviceEntities.map((entity) => entity.entity_id),
          clearManual,
        ),
      );
    } catch (err) {
      setError((err as Error).message);
      setStatus('error');

      // Try to at least get the device entities for manual mapping
      try {
        const { entities } = await getDeviceEntities(deviceId);
        setAllEntities(entities);
      } catch {
        // Ignore - we'll just have no entities
      }
    }
  }, [deviceId, profileId]);

  useEffect(() => {
    runDiscovery();
  }, [runDiscovery]);

  const handleConfirmClearManual = () => {
    setShowClearManualConfirm(false);
    runDiscovery({ clearManual: true });
  };

  const manualOverrideCount = countManualOverrides(manualOverrides);

  const handleOverride = (templateKey: string, entityId: string) => {
    setValidationErrors(null);
    setManualOverrides((prev) => ({
      ...prev,
      [templateKey]: entityId,
    }));
  };

  const buildFinalMappings = (): EntityMappings => {
    if (!discoveryResult) {
      return {
        discoveredAt: new Date().toISOString(),
        autoMatchedCount: 0,
        manuallyMappedCount: Object.keys(manualOverrides).length,
      };
    }

    // Start with suggested mappings
    const mappings: EntityMappings = {
      ...discoveryResult.suggestedMappings,
      discoveredAt: new Date().toISOString(),
      autoMatchedCount: discoveryResult.matchedCount,
      manuallyMappedCount: Object.keys(manualOverrides).length,
    };

    // Apply manual overrides. Every representation of an overridden field is replaced
    // (e.g. "presence" and "presenceEntity", or "zone1BeginX" and zoneConfigEntities.zone1.beginX),
    // so the auto-matched entity cannot win over the user's choice later on.
    // Deep-copy the suggestions first so the discovery result itself is never mutated.
    const withSuggestions = JSON.parse(JSON.stringify(mappings)) as EntityMappings;
    return applyOverridesToNestedMappings(withSuggestions, manualOverrides);
  };

  const handleContinue = async () => {
    setSaving(true);
    setValidationErrors(null);
    try {
      const mappings = buildFinalMappings();

      // Validate mappings against HA before saving/continuing
      try {
        const validation = await validateMappings(deviceId, mappings);
        if (!validation.valid) {
          const summary = validation.errors.slice(0, 5).map((e) => `${e.key} (${e.entityId}): ${e.error}`).join('; ');
          setValidationErrors(`Validation failed for ${validation.errors.length} entr${validation.errors.length === 1 ? 'y' : 'ies'}: ${summary}`);
          setSaving(false);
          return;
        }
      } catch (err) {
        setValidationErrors(`Validation failed: ${(err as Error).message}`);
        setSaving(false);
        return;
      }

      // Convert EntityMappings to flat DeviceMapping format for storage
      const flatMappings: Record<string, string> = {};

      // Known metadata keys that are NOT entity IDs
      const metadataKeys = new Set(['discoveredAt', 'autoMatchedCount', 'manuallyMappedCount']);

      // Extract flat entity mappings from the nested structure
      for (const [key, value] of Object.entries(mappings)) {
        // Skip metadata keys
        if (metadataKeys.has(key)) continue;

        // Capture ALL string values that look like entity IDs (contain a dot like "sensor.device_name")
        // This handles both legacy keys (presenceEntity) and new format keys (maxDistance, polygonZonesEnabled)
        if (typeof value === 'string' && value.includes('.')) {
          flatMappings[key] = value;
        }
      }

      // Handle zone config entities - convert 'zone1.beginX' -> 'zone1BeginX' to match profile entities keys
      if (mappings.zoneConfigEntities) {
        for (const [zoneKey, zoneData] of Object.entries(mappings.zoneConfigEntities)) {
          if (zoneData && typeof zoneData === 'object') {
            // Extract zone number from 'zone1', 'zone2', etc.
            const zoneNum = zoneKey.replace('zone', '');
            for (const [prop, entityId] of Object.entries(zoneData as unknown as Record<string, string>)) {
              if (entityId) {
                // Convert 'beginX' to 'BeginX', combine: zone1BeginX
                const capitalizedProp = prop.charAt(0).toUpperCase() + prop.slice(1);
                flatMappings[`zone${zoneNum}${capitalizedProp}`] = entityId;
              }
            }
          }
        }
      }

      // Handle exclusion zone entities - convert 'exclusion1.beginX' -> 'exclusion1BeginX'
      if (mappings.exclusionZoneEntities) {
        for (const [zoneKey, zoneData] of Object.entries(mappings.exclusionZoneEntities)) {
          if (zoneData && typeof zoneData === 'object') {
            // Extract exclusion number from 'exclusion1', 'exclusion2', etc.
            const exclusionNum = zoneKey.replace('exclusion', '');
            for (const [prop, entityId] of Object.entries(zoneData as unknown as Record<string, string>)) {
              if (entityId) {
                const capitalizedProp = prop.charAt(0).toUpperCase() + prop.slice(1);
                flatMappings[`exclusion${exclusionNum}${capitalizedProp}`] = entityId;
              }
            }
          }
        }
      }

      // Handle entry zone config entities - convert 'entry1.beginX' -> 'entry1BeginX'
      if (mappings.entryZoneConfigEntities) {
        for (const [zoneKey, zoneData] of Object.entries(mappings.entryZoneConfigEntities)) {
          if (zoneData && typeof zoneData === 'object') {
            // Extract entry number from 'entry1', 'entry2', etc.
            const entryNum = zoneKey.replace('entry', '');
            for (const [prop, entityId] of Object.entries(zoneData as unknown as Record<string, string>)) {
              if (entityId) {
                const capitalizedProp = prop.charAt(0).toUpperCase() + prop.slice(1);
                flatMappings[`entry${entryNum}${capitalizedProp}`] = entityId;
              }
            }
          }
        }
      }

      // Handle polygon zone entities - convert 'zone1' -> 'polygonZone1' to match profile entities keys
      if (mappings.polygonZoneEntities) {
        for (const [zoneKey, entityId] of Object.entries(mappings.polygonZoneEntities)) {
          if (entityId) {
            // Convert 'zone1' to 'polygonZone1', 'zone2' to 'polygonZone2', etc.
            const index = zoneKey.replace('zone', '');
            flatMappings[`polygonZone${index}`] = entityId;
          }
        }
      }

      // Handle polygon exclusion entities - convert 'exclusion1' -> 'polygonExclusion1'
      if (mappings.polygonExclusionEntities) {
        for (const [zoneKey, entityId] of Object.entries(mappings.polygonExclusionEntities)) {
          if (entityId) {
            // Convert 'exclusion1' to 'polygonExclusion1', etc.
            const index = zoneKey.replace('exclusion', '');
            flatMappings[`polygonExclusion${index}`] = entityId;
          }
        }
      }

      // Handle polygon entry entities - convert 'entry1' -> 'polygonEntry1'
      if (mappings.polygonEntryEntities) {
        for (const [zoneKey, entityId] of Object.entries(mappings.polygonEntryEntities)) {
          if (entityId) {
            // Convert 'entry1' to 'polygonEntry1', etc.
            const index = zoneKey.replace('entry', '');
            flatMappings[`polygonEntry${index}`] = entityId;
          }
        }
      }

      // Handle tracking targets - convert 'target1.x' -> 'target1X' to match profile entities keys
      if (mappings.trackingTargets) {
        for (const [targetKey, targetData] of Object.entries(mappings.trackingTargets)) {
          if (targetData && typeof targetData === 'object') {
            // Extract target number from 'target1', 'target2', etc.
            const targetNum = targetKey.replace('target', '');
            for (const [prop, entityId] of Object.entries(targetData as unknown as Record<string, string>)) {
              if (entityId) {
                // Convert 'x' to 'X', 'speed' to 'Speed', etc. and combine: target1X, target1Speed
                const capitalizedProp = prop.charAt(0).toUpperCase() + prop.slice(1);
                flatMappings[`target${targetNum}${capitalizedProp}`] = entityId;
              }
            }
          }
        }
      }

      // Handle settings entities - these are stored with their key directly (e.g., 'maxDistance')
      // so deviceEntityService.getSettingsGrouped() can find them by key
      if (mappings.settingsEntities) {
        for (const [settingKey, entityId] of Object.entries(mappings.settingsEntities)) {
          if (entityId) {
            flatMappings[settingKey] = entityId;
          }
        }
      }

      // Manual choices are applied last so none of the conversions above can revert one
      // to the auto-matched entity, and alias keys (e.g. presence/presenceEntity) stay in sync.
      const finalFlatMappings = applyOverridesToFlatMappings(flatMappings, manualOverrides);

      // Build device mapping for storage
      const existingServiceMappings = existingMapping?.serviceMappings;
      const serviceConfirmedByUser = existingMapping?.serviceConfirmedByUser ?? false;
      let mergedServiceMappings = existingServiceMappings;
      if (!serviceConfirmedByUser && Object.keys(discoveredServices).length > 0) {
        mergedServiceMappings = {
          ...existingServiceMappings,
          ...discoveredServices,
        };
      }

      const deviceMapping: DeviceMapping = {
        deviceId,
        profileId,
        deviceName,
        discoveredAt: mappings.discoveredAt || new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        confirmedByUser: true, // User confirmed by clicking Continue
        autoMatchedCount: mappings.autoMatchedCount || 0,
        manuallyMappedCount: mappings.manuallyMappedCount || 0,
        mappings: finalFlatMappings,
        unmappedEntities: discoveryResult?.results
          .filter(r => !r.matchedEntityId && !manualOverrides[r.templateKey])
          .map(r => r.templateKey) || [],
        serviceMappings: mergedServiceMappings,
        serviceConfirmedByUser,
      };

      // Save to device storage
      const savedMapping = await saveDeviceMapping(deviceMapping);
      if (!savedMapping) {
        throw new Error('Failed to save device mapping');
      }

      // Refresh the context cache
      await refreshMapping(deviceId);

      // Continue with the legacy flow
      onComplete(mappings, savedMapping);
    } catch (err) {
      console.error('Failed to save device mapping:', err);
      setError(err instanceof Error ? err.message : 'Failed to save device mapping');
      setSaving(false);
      return;
    } finally {
      setSaving(false);
    }
  };

  const toggleGroup = (groupName: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) {
        next.delete(groupName);
      } else {
        next.add(groupName);
      }
      return next;
    });
  };

  const getConfidenceIcon = (confidence: string) => {
    switch (confidence) {
      case 'exact':
        return '✓';
      case 'conflict':
        return '!';
      case 'suffix':
      case 'name':
        return '~';
      default:
        return '?';
    }
  };

  const getConfidenceColor = (confidence: string) => {
    switch (confidence) {
      case 'exact':
        return 'text-green-400';
      case 'conflict':
        return 'text-orange-400';
      case 'suffix':
      case 'name':
        return 'text-yellow-400';
      default:
        return 'text-red-400';
    }
  };

  const renderEntityRow = (result: EntityMatchResult) => {
    const effectiveEntityId = manualOverrides[result.templateKey] || result.matchedEntityId;
    const isOverridden = !!manualOverrides[result.templateKey];
    const isMatched = !!effectiveEntityId;
    const needsReview = result.matchConfidence === 'conflict' || (!result.matchedEntityId && !result.isOptional);
    const matchedEntity = effectiveEntityId ? entityById.get(effectiveEntityId) : undefined;
    const isDisabled = !!matchedEntity?.disabled_by;

    const renderOptionLabel = (entityId: string) => {
      const entity = entityById.get(entityId);
      const name = entity?.name ? ` (${entity.name})` : '';
      const disabled = entity?.disabled_by ? ' [disabled]' : entity?.hidden_by ? ' [hidden]' : '';
      return `${entityId}${name}${disabled}`;
    };

    const buildOptions = (): string[] => {
      const options: string[] = [];
      const seen = new Set<string>();

      if (effectiveEntityId) {
        options.push(effectiveEntityId);
        seen.add(effectiveEntityId);
      }
      if (result.matchedEntityId && !seen.has(result.matchedEntityId)) {
        options.push(result.matchedEntityId);
        seen.add(result.matchedEntityId);
      }

      const source = result.candidates.length > 0 ? result.candidates : allEntities.map((e) => e.entity_id);
      for (const entityId of source) {
        if (seen.has(entityId)) continue;
        seen.add(entityId);
        options.push(entityId);
      }

      return options;
    };

    return (
      <div
        key={result.templateKey}
        className={`flex items-center justify-between py-2 px-3 rounded-lg ${
          isMatched
            ? needsReview
              ? 'bg-orange-500/10 border border-orange-500/30'
              : 'bg-slate-800/30'
            : 'bg-red-500/10 border border-red-500/30'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className={`text-lg ${isMatched ? getConfidenceColor(result.matchConfidence) : 'text-red-400'}`}>
            {isMatched ? (isOverridden ? '✎' : getConfidenceIcon(result.matchConfidence)) : '✗'}
          </span>
          <span className="text-sm text-slate-300 truncate">
            {getTemplateKeyLabel(result.templateKey)}
          </span>
          {result.isOptional && (
            <span className="text-xs text-slate-500">(optional)</span>
          )}
          {needsReview && (
            <span className="text-xs text-orange-300 ml-2">Review</span>
          )}
          {result.polygonSlotUnmatched && !isOverridden && (
            <span
              className="text-xs text-red-300 ml-2"
              title={unmatchedPolygonSlotMessage([getTemplateKeyLabel(result.templateKey)])}
            >
              Couldn't be matched
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 ml-2">
          {isMatched && !isOverridden ? (
            <span
              className="text-xs text-slate-400 font-mono break-all max-w-[360px]"
              title={effectiveEntityId || undefined}
            >
              {effectiveEntityId}
            </span>
          ) : (
            <select
              value={effectiveEntityId || ''}
              onChange={(e) => handleOverride(result.templateKey, e.target.value)}
              className="text-xs bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-300 max-w-[320px]"
            >
              <option value="">Select entity...</option>
              {buildOptions().map((candidate) => (
                <option key={candidate} value={candidate}>
                  {renderOptionLabel(candidate)}
                </option>
              ))}
            </select>
          )}

          {isMatched && isDisabled && (
            <span className="text-xs text-amber-300 border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 rounded">
              Disabled in HA
            </span>
          )}

          {isMatched && !isOverridden && (
            <button
              onClick={() => handleOverride(result.templateKey, result.matchedEntityId || '')}
              className="text-xs text-slate-500 hover:text-slate-300"
              title="Change entity"
            >
              ✎
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderGroupedResults = () => {
    if (!discoveryResult) return null;

    const groups = groupMatchResultsByCategory(discoveryResult.results);

    return (
      <div className="space-y-3">
        {Object.entries(groups).map(([groupName, results]) => {
          const matchedCount = results.filter((r) => r.matchedEntityId || manualOverrides[r.templateKey]).length;
          const totalRequired = results.filter((r) => !r.isOptional).length;
          const isExpanded = expandedGroups.has(groupName);
          const hasUnmatched = results.some((r) => !r.matchedEntityId && !r.isOptional && !manualOverrides[r.templateKey]);
          const disabledCount = results.reduce((count, r) => {
            const entityId = manualOverrides[r.templateKey] || r.matchedEntityId;
            if (!entityId) return count;
            const entity = entityById.get(entityId);
            if (entity?.disabled_by) {
              return count + 1;
            }
            return count;
          }, 0);

          return (
            <div key={groupName} className="border border-slate-700 rounded-lg overflow-hidden">
              <button
                onClick={() => toggleGroup(groupName)}
                className={`w-full flex items-center justify-between px-4 py-3 text-left ${
                  hasUnmatched ? 'bg-red-500/10' : 'bg-slate-800/50'
                } hover:bg-slate-800/70 transition-colors`}
              >
                <div className="flex items-center gap-2">
                  <span className={hasUnmatched ? 'text-red-400' : 'text-green-400'}>
                    {hasUnmatched ? '⚠' : '✓'}
                  </span>
                  <span className="font-medium text-slate-200">{groupName}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-400">
                    {matchedCount}/{results.length} matched
                  </span>
                  {disabledCount > 0 && (
                    <span className="text-xs text-amber-200 border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 rounded">
                      Disabled: {disabledCount}
                    </span>
                  )}
                  <span className="text-slate-500">{isExpanded ? '▼' : '▶'}</span>
                </div>
              </button>

              {isExpanded && (
                <div className="px-3 py-2 space-y-1 bg-slate-900/50">
                  {results.map(renderEntityRow)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Polygon slots the device supports that discovery couldn't match and the user hasn't picked yet.
  const unmatchedPolygonSlotLabels = discoveryResult
    ? discoveryResult.results
        .filter((r) => r.polygonSlotUnmatched && !manualOverrides[r.templateKey])
        .map((r) => getTemplateKeyLabel(r.templateKey))
    : [];

  const canContinue = status === 'success' || status === 'partial';
  const totalMatched = discoveryResult
    ? discoveryResult.matchedCount + Object.keys(manualOverrides).filter((k) => manualOverrides[k]).length
    : 0;
  const totalEntities = discoveryResult?.results.length || 0;
  const percentage = totalEntities > 0 ? Math.round((totalMatched / totalEntities) * 100) : 0;
  const disabledMatchedCount = useMemo(() => {
    if (!discoveryResult) return 0;
    let count = 0;
    for (const result of discoveryResult.results) {
      const entityId = manualOverrides[result.templateKey] || result.matchedEntityId;
      if (!entityId) continue;
      const entity = entityById.get(entityId);
      if (entity?.disabled_by) {
        count += 1;
      }
    }
    return count;
  }, [discoveryResult, manualOverrides, entityById]);

  return (
    <div className="h-full flex flex-col bg-slate-900">
      {/* Header */}
      <div className="flex-shrink-0 px-6 py-4 border-b border-slate-700">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          <div>
            <h2 className="text-lg font-semibold text-white">Discovering Entities</h2>
            <p className="text-sm text-slate-400">{deviceName}</p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
        {status === 'loading' && (
          <div className="flex flex-col items-center justify-center py-16">
            <div className="w-12 h-12 border-4 border-aqua-500 border-t-transparent rounded-full animate-spin mb-4" />
            <p className="text-slate-300">Discovering entities for your device...</p>
            <p className="text-sm text-slate-500 mt-1">This may take a few seconds</p>
          </div>
        )}

        {status === 'error' && (
          <div className="flex flex-col items-center justify-center py-16">
            <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mb-4">
              <span className="text-3xl text-red-400">!</span>
            </div>
            <p className="text-red-400 font-medium mb-2">Discovery Failed</p>
            <p className="text-sm text-slate-400 text-center max-w-md">{error}</p>
            <button
              onClick={() => runDiscovery()}
              className="mt-4 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors"
            >
              Try Again
            </button>
          </div>
        )}

        {(status === 'success' || status === 'partial') && discoveryResult && (
          <>
            {/* Summary */}
            <div className={`mb-6 p-4 rounded-xl ${status === 'success' ? 'bg-green-500/10 border border-green-500/30' : 'bg-yellow-500/10 border border-yellow-500/30'}`}>
              <div className="flex items-center gap-3 mb-3">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${status === 'success' ? 'bg-green-500/20' : 'bg-yellow-500/20'}`}>
                  <span className={`text-xl ${status === 'success' ? 'text-green-400' : 'text-yellow-400'}`}>
                    {status === 'success' ? '✓' : '!'}
                  </span>
                </div>
                <div>
                  <p className={`font-medium ${status === 'success' ? 'text-green-400' : 'text-yellow-400'}`}>
                    {status === 'success' ? 'All entities matched!' : 'Some entities need attention'}
                  </p>
                  <p className="text-sm text-slate-400">
                    Found {totalMatched} of {totalEntities} entities ({percentage}%)
                  </p>
                </div>
              </div>

              {/* Progress bar */}
              <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${status === 'success' ? 'bg-green-500' : 'bg-yellow-500'}`}
                  style={{ width: `${percentage}%` }}
                />
              </div>

              {validationErrors && (
                <div className="mt-3 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-300">
                  {validationErrors}
                </div>
              )}
              {disabledMatchedCount > 0 && (
                <div className="mt-3 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-sm text-amber-200">
                  {disabledMatchedCount} matched entr{disabledMatchedCount === 1 ? 'y is' : 'ies are'} disabled in Home Assistant.
                  Enable {disabledMatchedCount === 1 ? 'it' : 'them'} in HA and everything should work without re-syncing.
                </div>
              )}
              {error && status !== 'error' && (
                <div className="mt-3 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-sm text-red-300">
                  {error}
                </div>
              )}
            </div>

            {/* Conflict / review hint */}
            {discoveryResult && (
              <div className="text-sm text-slate-400">
                {discoveryResult.results.filter((r) => r.matchConfidence === 'conflict').length > 0 && (
                  <p className="text-orange-300">
                    Review needed: {discoveryResult.results.filter((r) => r.matchConfidence === 'conflict').length} conflicted entries.
                  </p>
                )}
                {discoveryResult.results.filter((r) => !r.matchedEntityId && !r.isOptional).length > 0 && (
                  <p>Unmatched required: {discoveryResult.results.filter((r) => !r.matchedEntityId && !r.isOptional).length}</p>
                )}
                {unmatchedPolygonSlotLabels.length > 0 && (
                  <p className="mt-1 text-red-300" title={unmatchedPolygonSlotMessage(unmatchedPolygonSlotLabels)}>
                    {unmatchedPolygonSlotMessage(unmatchedPolygonSlotLabels)}
                  </p>
                )}
              </div>
            )}

            {/* Entity groups */}
            {renderGroupedResults()}

            {/* Re-discover buttons */}
            <div className="mt-4 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => runDiscovery()}
                className="text-sm text-slate-400 hover:text-slate-200 flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Re-discover entities
              </button>
              {manualOverrideCount > 0 && (
                <>
                  <p className="text-xs text-slate-500">
                    {manualOverrideCount} manually mapped entit{manualOverrideCount === 1 ? 'y is' : 'ies are'} kept when re-discovering.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowClearManualConfirm(true)}
                    className="text-sm text-red-400 hover:text-red-300"
                  >
                    Clear manual mappings &amp; re-sync
                  </button>
                </>
              )}
            </div>

            {/* Service Mapping Selector - for firmware service mapping */}
            <div className="mt-6 pt-4 border-t border-slate-700">
              {(() => {
                const displayMapping: DeviceMapping =
                  existingMapping ??
                  ({
                    deviceId,
                    profileId,
                    deviceName,
                    discoveredAt: new Date().toISOString(),
                    lastUpdated: new Date().toISOString(),
                    confirmedByUser: false,
                    autoMatchedCount: 0,
                    manuallyMappedCount: 0,
                    mappings: {},
                    unmappedEntities: [],
                    serviceMappings: existingMapping?.serviceMappings,
                    serviceConfirmedByUser: existingMapping?.serviceConfirmedByUser ?? false,
                  } as DeviceMapping);

                return (
                  <ServiceMappingSelector
                    deviceId={deviceId}
                    mapping={displayMapping}
                    discoveredServices={discoveredServices}
                    onUpdated={async () => {
                      // Refresh mapping data after service mapping update
                      await refreshMapping(deviceId);
                      const updated = await getMapping(deviceId);
                      if (updated) {
                        setExistingMapping(updated);
                      }
                    }}
                  />
                );
              })()}
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex-shrink-0 px-6 py-4 border-t border-slate-700 flex justify-between">
        <button
          onClick={onCancel}
          className="px-4 py-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={handleContinue}
          disabled={!canContinue || saving}
          className={`px-6 py-2 rounded-lg font-medium transition-colors ${
            canContinue && !saving
              ? 'bg-aqua-500 hover:bg-aqua-400 text-slate-900'
              : 'bg-slate-700 text-slate-500 cursor-not-allowed'
          }`}
        >
          {saving ? 'Saving...' : 'Continue'}
        </button>
      </div>

      {/* Confirm: clear manual mappings and re-sync */}
      {showClearManualConfirm && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" />
          <div className="relative z-10 w-full max-w-md mx-4 rounded-2xl border border-amber-500/40 bg-slate-900/95 shadow-2xl p-6">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center">
                <span className="text-xl text-amber-400">!</span>
              </div>
              <h3 className="text-lg font-semibold text-white">Clear manual mappings?</h3>
            </div>
            <p className="text-sm text-slate-300">
              This discards {manualOverrideCount} manually mapped entit{manualOverrideCount === 1 ? 'y' : 'ies'}, including
              choices saved previously, and re-runs discovery using automatic matching only. Entities that cannot be
              matched automatically will be left unmapped.
            </p>
            <p className="mt-2 text-sm text-slate-400">
              Your saved mapping is only replaced when you press Continue afterwards.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowClearManualConfirm(false)}
                className="px-4 py-2 text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClearManual}
                className="px-4 py-2 rounded-lg font-medium bg-red-500 hover:bg-red-400 text-white transition-colors"
              >
                Clear &amp; re-sync
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
