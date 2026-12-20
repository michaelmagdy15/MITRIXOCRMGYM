import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  CheckCircle2,
  Dumbbell,
  Edit3,
  MapPin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  FULL_EXERCISE_CATALOG,
  type ExerciseCatalogItem,
} from '../data/exerciseLibraryData';
import {
  DEFAULT_INZAN_FLOOR_STATIONS,
  INZAN_FLOOR_ZONES,
  type GymFloorStation,
  type GymFloorZoneId,
} from '../data/inzanGymFloorPlan';
import {
  findExercisesForStation,
  findStationsForExercise,
} from '../utils/floorPlanMatcher';
import { toast } from 'sonner';

interface GymFloorPlan2DProps {
  mode: 'staff' | 'member';
  highlightedExercise?: ExerciseCatalogItem | null;
  onClearHighlight?: () => void;
  onSelectExercise?: (ex: ExerciseCatalogItem) => void;
  onAddExerciseToStage?: (ex: ExerciseCatalogItem) => void;
}

export default function GymFloorPlan2D({
  mode,
  highlightedExercise = null,
  onClearHighlight,
  onSelectExercise,
  onAddExerciseToStage,
}: GymFloorPlan2DProps) {
  const [stations, setStations] = useState<GymFloorStation[]>(DEFAULT_INZAN_FLOOR_STATIONS);
  const [selectedStationId, setSelectedStationId] = useState<string>(
    DEFAULT_INZAN_FLOOR_STATIONS[0]?.id || 'st_power_racks'
  );
  const [zoneFilter, setZoneFilter] = useState<'all' | GymFloorZoneId>('all');
  const [exerciseSearch, setExerciseSearch] = useState('');
  const [editingStation, setEditingStation] = useState(false);
  const [editName, setEditName] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'maintenance'>('active');
  const [savingStation, setSavingStation] = useState(false);

  // Load persisted floor overrides (names, notes, maintenance badges)
  useEffect(() => {
    getDoc(doc(db, 'settings', 'inzanFloorPlan'))
      .then((snap) => {
        if (!snap.exists()) return;
        const overrides = snap.data()?.stations as Record<string, Partial<GymFloorStation>> | undefined;
        if (!overrides || typeof overrides !== 'object') return;
        setStations(
          DEFAULT_INZAN_FLOOR_STATIONS.map((base) => {
            const ov = overrides[base.id];
            return ov ? { ...base, ...ov, id: base.id } : base;
          })
        );
      })
      .catch(() => {});
  }, []);

  const matchedStationsForExercise = useMemo(() => {
    if (!highlightedExercise) return [];
    return findStationsForExercise(highlightedExercise, stations);
  }, [highlightedExercise, stations]);

  const highlightedStationIds = useMemo(
    () => new Set(matchedStationsForExercise.map((s) => s.id)),
    [matchedStationsForExercise]
  );

  // Auto-select top matching station when an exercise is located on the map
  useEffect(() => {
    const firstMatch = matchedStationsForExercise[0];
    if (firstMatch) {
      setSelectedStationId(firstMatch.id);
      setZoneFilter('all');
    }
  }, [matchedStationsForExercise]);

  const selectedStation = useMemo(
    () => stations.find((s) => s.id === selectedStationId) || stations[0],
    [stations, selectedStationId]
  );

  useEffect(() => {
    if (selectedStation) {
      setEditName(selectedStation.name);
      setEditNotes(selectedStation.notes || '');
      setEditStatus(selectedStation.status || 'active');
    }
  }, [selectedStation?.id, selectedStation?.name, selectedStation?.notes, selectedStation?.status]);

  const stationExercises = useMemo(() => {
    if (!selectedStation) return [];
    const list = findExercisesForStation(selectedStation, FULL_EXERCISE_CATALOG, 80);
    const q = exerciseSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (ex) =>
        ex.name.toLowerCase().includes(q) ||
        ex.equipment.toLowerCase().includes(q) ||
        ex.category.toLowerCase().includes(q)
    );
  }, [selectedStation, exerciseSearch]);

  const handleSaveStationOverride = async () => {
    if (!selectedStation) return;
    setSavingStation(true);
    try {
      const updated = stations.map((st) =>
        st.id === selectedStation.id
          ? {
              ...st,
              name: editName.trim() || st.name,
              notes: editNotes.trim(),
              status: editStatus,
            }
          : st
      );
      const overrideMap: Record<string, { name: string; notes: string; status: 'active' | 'maintenance' }> = {};
      for (const st of updated) {
        overrideMap[st.id] = {
          name: st.name,
          notes: st.notes || '',
          status: st.status || 'active',
        };
      }
      await setDoc(
        doc(db, 'settings', 'inzanFloorPlan'),
        { stations: overrideMap, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      setStations(updated);
      setEditingStation(false);
      toast.success(`Saved floor station "${editName.trim() || selectedStation.name}"`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save station update');
    } finally {
      setSavingStation(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Explanation & Active Reverse-Lookup Banner */}
      <Card className="rounded-2xl border bg-gradient-to-br from-card via-card to-emerald-500/5">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <MapPin className="h-4 w-4 text-emerald-500 shrink-0" />
              <h3 className="text-sm sm:text-base font-black tracking-tight">
                Interactive 2D Inzan Gym Floor Map (Bidirectional)
              </h3>
              <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-500">
                16 Floor Bays
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Tap any machine bay on the map to see every doable exercise GIF — or click <strong>Find on 2D Map</strong> from any exercise to highlight its bay.
            </p>
          </div>

          {highlightedExercise && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-xs">
              <MapPin className="h-4 w-4 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-foreground block truncate">
                  Locating: {highlightedExercise.name}
                </span>
                <span className="text-[11px] text-emerald-600 dark:text-emerald-300">
                  Highlighted {matchedStationsForExercise.map((s) => `${s.bayCode} ${s.name}`).join(', ')}
                </span>
              </div>
              {onClearHighlight && (
                <button
                  type="button"
                  onClick={onClearHighlight}
                  className="p-1 rounded-md hover:bg-background/60 text-muted-foreground"
                  title="Clear highlight"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Zone Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setZoneFilter('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
            zoneFilter === 'all'
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-background text-muted-foreground hover:text-foreground'
          }`}
        >
          All Zones ({stations.length})
        </button>
        {(Object.keys(INZAN_FLOOR_ZONES) as GymFloorZoneId[]).map((zKey) => (
          <button
            key={zKey}
            type="button"
            onClick={() => setZoneFilter(zKey)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
              zoneFilter === zKey
                ? 'bg-foreground text-background border-foreground'
                : 'bg-background text-muted-foreground hover:text-foreground'
            }`}
          >
            {INZAN_FLOOR_ZONES[zKey].label}
          </button>
        ))}
      </div>

      {/* Main Split: 2D Interactive SVG Map + Right Station/Exercises Drawer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Card className="xl:col-span-7 rounded-2xl overflow-hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold">Inzan Floor Plan Blueprint</CardTitle>
            <CardDescription className="text-[11px]">
              Click any bay block to inspect equipment and load matching animated exercise tutorials.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-3 sm:p-4">
            <div className="w-full rounded-2xl border bg-zinc-950 p-2 overflow-x-auto">
              <svg
                viewBox="0 0 1000 620"
                className="w-full h-auto min-w-[600px] select-none"
                role="img"
                aria-label="Inzan Athletics 2D Interactive Gym Floor Plan"
              >
                {/* Architectural grid backdrop */}
                <defs>
                  <pattern id="inzanFloorGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path
                      d="M 40 0 L 0 0 0 40"
                      fill="none"
                      stroke="rgba(255,255,255,0.05)"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>
                <rect x="0" y="0" width="1000" height="620" rx="16" fill="#090b10" />
                <rect x="0" y="0" width="1000" height="620" rx="16" fill="url(#inzanFloorGrid)" />

                {/* Zone Header Captions */}
                <text x="26" y="34" fill="#10b981" fontSize="12" fontWeight="700" letterSpacing="1.5">
                  ZONE A · FREE WEIGHTS
                </text>
                <text x="268" y="34" fill="#3b82f6" fontSize="12" fontWeight="700" letterSpacing="1.5">
                  ZONE B · STRENGTH &amp; CABLE MACHINES
                </text>
                <text x="710" y="34" fill="#f59e0b" fontSize="12" fontWeight="700" letterSpacing="1.5">
                  ZONE C · CALISTHENICS &amp; TURF
                </text>
                <text x="26" y="454" fill="#f43f5e" fontSize="12" fontWeight="700" letterSpacing="1.5">
                  ZONE D · CONDITIONING &amp; CARDIO
                </text>
                <text x="710" y="454" fill="#a78bfa" fontSize="12" fontWeight="700" letterSpacing="1.5">
                  ZONE E · CLINIC &amp; HUB
                </text>

                {/* Stations */}
                {stations.map((st) => {
                  const zoneMeta = INZAN_FLOOR_ZONES[st.zone];
                  const isSelected = selectedStation?.id === st.id;
                  const isHighlighted = highlightedStationIds.has(st.id);
                  const dimmed = zoneFilter !== 'all' && st.zone !== zoneFilter;
                  const isMaintenance = st.status === 'maintenance';

                  return (
                    <g
                      key={st.id}
                      onClick={() => {
                        setSelectedStationId(st.id);
                        setEditingStation(false);
                      }}
                      className="cursor-pointer transition-opacity"
                      style={{ opacity: dimmed ? 0.22 : 1 }}
                    >
                      {isHighlighted && (
                        <rect
                          x={st.x - 5}
                          y={st.y - 5}
                          width={st.w + 10}
                          height={st.h + 10}
                          rx="16"
                          fill="none"
                          stroke="#34d399"
                          strokeWidth="3"
                          strokeDasharray="6 4"
                        />
                      )}
                      <rect
                        x={st.x}
                        y={st.y}
                        width={st.w}
                        height={st.h}
                        rx="12"
                        fill={isSelected ? 'rgba(255,255,255,0.12)' : zoneMeta.fill}
                        stroke={
                          isMaintenance
                            ? '#f59e0b'
                            : isHighlighted
                            ? '#34d399'
                            : isSelected
                            ? '#ffffff'
                            : zoneMeta.stroke
                        }
                        strokeWidth={isSelected || isHighlighted ? 2.5 : 1.4}
                      />

                      {/* Bay Code Badge */}
                      <rect
                        x={st.x + 10}
                        y={st.y + 10}
                        width="32"
                        height="20"
                        rx="6"
                        fill={isMaintenance ? '#f59e0b' : zoneMeta.stroke}
                      />
                      <text
                        x={st.x + 26}
                        y={st.y + 24}
                        textAnchor="middle"
                        fill="#090b10"
                        fontSize="11"
                        fontWeight="800"
                      >
                        {st.bayCode}
                      </text>

                      {isMaintenance && (
                        <text
                          x={st.x + st.w - 10}
                          y={st.y + 24}
                          textAnchor="end"
                          fill="#fbbf24"
                          fontSize="10"
                          fontWeight="700"
                        >
                          MAINT
                        </text>
                      )}

                      {/* Station Title & Tags */}
                      <foreignObject
                        x={st.x + 10}
                        y={st.y + 36}
                        width={st.w - 20}
                        height={st.h - 44}
                      >
                        <div className="flex flex-col justify-between h-full text-left">
                          <div className="text-[12px] leading-tight font-bold text-white line-clamp-2">
                            {st.name}
                          </div>
                          <div className="text-[10px] text-zinc-300 truncate">
                            {st.equipmentTags.length > 0
                              ? st.equipmentTags.join(' · ')
                              : st.zone === 'club_hub'
                              ? 'Scan / Recovery / Service'
                              : 'Open Floor'}
                          </div>
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
              </svg>
            </div>
          </CardContent>
        </Card>

        {/* Right Side: Selected Machine Details & Doable Exercises */}
        <Card className="xl:col-span-5 rounded-2xl">
          {selectedStation && (
            <>
              <CardHeader className="pb-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge className="font-mono text-xs">{selectedStation.bayCode}</Badge>
                      <Badge variant="outline" className={INZAN_FLOOR_ZONES[selectedStation.zone].badge}>
                        {INZAN_FLOOR_ZONES[selectedStation.zone].label}
                      </Badge>
                      {selectedStation.status === 'maintenance' && (
                        <Badge variant="destructive" className="text-[10px] gap-1">
                          <Wrench className="h-3 w-3" /> Under Maintenance
                        </Badge>
                      )}
                    </div>
                    <CardTitle className="text-base font-black mt-2">{selectedStation.name}</CardTitle>
                    {selectedStation.notes && (
                      <CardDescription className="text-xs mt-0.5">{selectedStation.notes}</CardDescription>
                    )}
                  </div>

                  {mode === 'staff' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingStation((prev) => !prev)}
                      className="h-8 text-xs gap-1 shrink-0"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {editingStation ? 'Cancel' : 'Edit Bay'}
                    </Button>
                  )}
                </div>

                {mode === 'staff' && editingStation && (
                  <div className="p-3 rounded-xl border bg-muted/30 space-y-2.5 text-xs">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Station Name</Label>
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Equipment / Floor Notes</Label>
                      <Input
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer font-semibold">
                        <input
                          type="checkbox"
                          checked={editStatus === 'maintenance'}
                          onChange={(e) =>
                            setEditStatus(e.target.checked ? 'maintenance' : 'active')
                          }
                        />
                        Mark station under maintenance
                      </label>
                      <Button
                        size="sm"
                        disabled={savingStation}
                        onClick={handleSaveStationOverride}
                        className="h-8 text-xs gap-1"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingStation ? 'Saving...' : 'Save'}
                      </Button>
                    </div>
                  </div>
                )}
              </CardHeader>

              <CardContent className="space-y-3">
                {selectedStation.zone === 'club_hub' ? (
                  <div className="p-4 rounded-xl border bg-muted/25 text-xs space-y-1.5">
                    <p className="font-bold text-foreground flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-violet-500" />
                      Club Amenity &amp; Diagnostic Bay
                    </p>
                    <p className="text-muted-foreground">
                      This bay is used for Visbody 3D scans, Cure Clinic sessions, digital lockers, or Earth&apos;s Kitchen pickup rather than strength exercises.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Dumbbell className="h-3.5 w-3.5 text-primary" />
                        Doable Exercises ({stationExercises.length})
                      </span>
                      {highlightedExercise && onClearHighlight && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={onClearHighlight}
                          className="h-7 text-[11px] gap-1"
                        >
                          <RotateCcw className="h-3 w-3" /> Reset Focus
                        </Button>
                      )}
                    </div>

                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                      <Input
                        value={exerciseSearch}
                        onChange={(e) => setExerciseSearch(e.target.value)}
                        placeholder={`Filter exercises on ${selectedStation.name}...`}
                        className="h-8 pl-8 text-xs"
                      />
                    </div>

                    <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                      {stationExercises.length === 0 ? (
                        <div className="p-6 text-center text-xs text-muted-foreground border rounded-xl">
                          No exercises match this filter inside {selectedStation.name}.
                        </div>
                      ) : (
                        stationExercises.map((ex) => {
                          const isHighlightedMatch =
                            highlightedExercise && highlightedExercise.id === ex.id;
                          return (
                            <div
                              key={ex.id}
                              className={`flex items-center justify-between gap-2.5 p-2 rounded-xl border transition-colors ${
                                isHighlightedMatch
                                  ? 'border-emerald-500 bg-emerald-500/10'
                                  : 'bg-background hover:bg-muted/40'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => onSelectExercise?.(ex)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                              >
                                {ex.gifUrl && (
                                  <img
                                    src={ex.gifUrl}
                                    alt={ex.name}
                                    loading="lazy"
                                    className="h-10 w-10 rounded-lg object-contain bg-white border p-0.5 shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-foreground truncate">
                                    {ex.name}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground">
                                    {ex.category} · {ex.equipment}
                                  </p>
                                </div>
                              </button>
                              {mode === 'staff' && onAddExerciseToStage && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => onAddExerciseToStage(ex)}
                                  className="h-8 px-2.5 text-[11px] font-bold shrink-0 gap-1"
                                >
                                  <Plus className="h-3 w-3" /> Stage
                                </Button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
