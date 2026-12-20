import React, { useState, useMemo } from 'react';
import { 
  PERMISSION_CATEGORIES, 
  PERMISSION_DEFINITIONS, 
  CategoryMetadata 
} from '../utils/permissions';
import { PermissionCategory, PermissionDefinition } from '../types';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { 
  Search, 
  Check, 
  X, 
  ChevronDown, 
  ChevronRight, 
  LayoutDashboard, 
  CreditCard, 
  Users, 
  UserPlus, 
  Scan, 
  Target, 
  Award, 
  Package, 
  BarChart3, 
  Coffee, 
  Settings,
  SlidersHorizontal,
  CheckCheck,
  Calculator
} from 'lucide-react';

interface PermissionMatrixEditorProps {
  permissions: Record<string, boolean>;
  onChange: (permissions: Record<string, boolean>) => void;
  readOnly?: boolean;
  compact?: boolean;
  className?: string;
  defaultExpanded?: boolean;
  singleColumnBelowXl?: boolean;
}

const CATEGORY_ICON_MAP: Record<string, React.ElementType> = {
  LayoutDashboard,
  CreditCard,
  Users,
  UserPlus,
  Scan,
  Target,
  Award,
  Package,
  BarChart3,
  Coffee,
  Settings,
  Calculator
};

export const PermissionMatrixEditor: React.FC<PermissionMatrixEditorProps> = ({
  permissions,
  onChange,
  readOnly = false,
  compact = false,
  className = '',
  defaultExpanded = false,
  singleColumnBelowXl = false
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const cat of PERMISSION_CATEGORIES) {
      initial[cat.id] = defaultExpanded;
    }
    return initial;
  });

  // Filter permissions based on search query and category filter
  const filteredPermissionsByCategory = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const result: Record<PermissionCategory, PermissionDefinition[]> = {
      dashboard: [],
      payments: [],
      finance: [],
      members: [],
      leads: [],
      attendance: [],
      classes: [],
      coaches: [],
      packages: [],
      reports: [],
      operations: [],
      settings: []
    };

    for (const def of PERMISSION_DEFINITIONS) {
      if (selectedCategory !== 'all' && def.category !== selectedCategory) {
        continue;
      }
      if (query) {
        const matchesLabel = def.label.toLowerCase().includes(query);
        const matchesKey = def.key.toLowerCase().includes(query);
        const matchesDesc = def.description.toLowerCase().includes(query);
        const matchesCat = def.category.toLowerCase().includes(query);
        if (!matchesLabel && !matchesKey && !matchesDesc && !matchesCat) {
          continue;
        }
      }
      result[def.category]?.push(def);
    }

    return result;
  }, [searchQuery, selectedCategory]);

  // If user searches, auto-expand categories with matching items
  React.useEffect(() => {
    if (searchQuery.trim().length > 0) {
      const allOpen: Record<string, boolean> = {};
      for (const cat of PERMISSION_CATEGORIES) {
        allOpen[cat.id] = true;
      }
      setExpandedCategories(allOpen);
    }
  }, [searchQuery]);

  // Calculation of totals
  const totalPermissionsCount = PERMISSION_DEFINITIONS.length;
  const totalEnabledCount = useMemo(() => {
    return PERMISSION_DEFINITIONS.filter(def => !!permissions[def.key]).length;
  }, [permissions]);

  const toggleCategory = (catId: string) => {
    setExpandedCategories(prev => ({
      ...prev,
      [catId]: !prev[catId]
    }));
  };

  const handleTogglePermission = (key: string) => {
    if (readOnly) return;
    const current = !!permissions[key];
    onChange({
      ...permissions,
      [key]: !current
    });
  };

  const handleSelectAllCategory = (catId: PermissionCategory, e: React.MouseEvent) => {
    e.stopPropagation();
    if (readOnly) return;
    const updated = { ...permissions };
    const defs = PERMISSION_DEFINITIONS.filter(d => d.category === catId);
    for (const def of defs) {
      updated[def.key] = true;
    }
    onChange(updated);
  };

  const handleDeselectAllCategory = (catId: PermissionCategory, e: React.MouseEvent) => {
    e.stopPropagation();
    if (readOnly) return;
    const updated = { ...permissions };
    const defs = PERMISSION_DEFINITIONS.filter(d => d.category === catId);
    for (const def of defs) {
      updated[def.key] = false;
    }
    onChange(updated);
  };

  const handleEnableAll = () => {
    if (readOnly) return;
    const updated = { ...permissions };
    for (const def of PERMISSION_DEFINITIONS) {
      updated[def.key] = true;
    }
    onChange(updated);
  };

  const handleDisableAll = () => {
    if (readOnly) return;
    const updated = { ...permissions };
    for (const def of PERMISSION_DEFINITIONS) {
      updated[def.key] = false;
    }
    onChange(updated);
  };

  const handleExpandAll = (expanded: boolean) => {
    const updated: Record<string, boolean> = {};
    for (const cat of PERMISSION_CATEGORIES) {
      updated[cat.id] = expanded;
    }
    setExpandedCategories(updated);
  };

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Top Controls Bar */}
      <div className="bg-card/70 border rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-5 w-5 text-primary" />
            <h4 className="text-base font-semibold text-foreground">Granular Permissions Matrix</h4>
            <Badge variant="outline" className="ml-2 font-mono text-xs">
              {totalEnabledCount} / {totalPermissionsCount} Active
            </Badge>
          </div>

          {!readOnly && (
            <div className="flex items-center gap-2 flex-wrap">
              <Button 
                type="button" 
                size="sm" 
                variant="outline" 
                onClick={handleEnableAll}
                className="text-xs h-8 px-2.5 hover:bg-primary/10 hover:text-primary"
              >
                <CheckCheck className="h-3.5 w-3.5 mr-1" />
                Enable All
              </Button>
              <Button 
                type="button" 
                size="sm" 
                variant="outline" 
                onClick={handleDisableAll}
                className="text-xs h-8 px-2.5 hover:bg-destructive/10 hover:text-destructive"
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Disable All
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => handleExpandAll(true)}
                className="text-xs h-8 px-2"
              >
                Expand All
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => handleExpandAll(false)}
                className="text-xs h-8 px-2"
              >
                Collapse
              </Button>
            </div>
          )}
        </div>

        {/* Search and Category Filter */}
        <div className="flex flex-col gap-2.5 pt-1">
          <div className="relative w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search by permission name, key (e.g. payments.delete), or feature description..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-9 h-9 text-sm rounded-xl"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                selectedCategory === 'all'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted'
              }`}
            >
              All ({PERMISSION_CATEGORIES.length})
            </button>
            {PERMISSION_CATEGORIES.map(cat => {
              const catDefs = PERMISSION_DEFINITIONS.filter(d => d.category === cat.id);
              const catEnabled = catDefs.filter(d => !!permissions[d.key]).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                    selectedCategory === cat.id
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'bg-muted/60 text-muted-foreground hover:bg-muted'
                  }`}
                >
                  <span>{cat.label}</span>
                  {catDefs.length > 0 && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                      selectedCategory === cat.id
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : catEnabled > 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-background/70 text-muted-foreground'
                    }`}>
                      {catEnabled}/{catDefs.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Category Accordion List */}
      <div className="space-y-3">
        {PERMISSION_CATEGORIES.map(category => {
          const defs = filteredPermissionsByCategory[category.id] || [];
          if (defs.length === 0) return null;

          const isExpanded = !!expandedCategories[category.id];
          const enabledInCategory = defs.filter(d => !!permissions[d.key]).length;
          const allInCategoryEnabled = defs.length > 0 && enabledInCategory === defs.length;
          const CategoryIcon = CATEGORY_ICON_MAP[category.iconName] || LayoutDashboard;

          return (
            <div 
              key={category.id} 
              className="border rounded-2xl overflow-hidden bg-card transition-all shadow-sm hover:border-primary/30"
            >
              {/* Category Header */}
              <div 
                onClick={() => toggleCategory(category.id)}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3.5 sm:p-4 bg-muted/30 hover:bg-muted/50 cursor-pointer select-none transition-colors border-b"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <div className={`p-2 rounded-xl shrink-0 ${allInCategoryEnabled ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}>
                    <CategoryIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-semibold text-sm sm:text-base text-foreground">
                        {category.label}
                      </h4>
                      <Badge 
                        variant={enabledInCategory > 0 ? 'default' : 'secondary'} 
                        className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
                          enabledInCategory === defs.length ? 'bg-emerald-600 hover:bg-emerald-700' : ''
                        }`}
                      >
                        {enabledInCategory} / {defs.length}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                      {category.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!readOnly && (
                    <div className="flex items-center gap-1.5 mr-1" onClick={e => e.stopPropagation()}>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={(e) => handleSelectAllCategory(category.id, e)}
                        className="h-7 text-xs px-2 text-muted-foreground hover:text-primary"
                      >
                        Select All
                      </Button>
                      <span className="text-muted-foreground/40 text-xs">|</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={(e) => handleDeselectAllCategory(category.id, e)}
                        className="h-7 text-xs px-2 text-muted-foreground hover:text-destructive"
                      >
                        Clear
                      </Button>
                    </div>
                  )}
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  )}
                </div>
              </div>

              {/* Permissions Checkbox Grid */}
              {isExpanded && (
                <div className={`p-3 sm:p-4 grid gap-3 bg-card/40 ${singleColumnBelowXl ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1 md:grid-cols-2'}`}>
                  {defs.map(def => {
                    const isChecked = !!permissions[def.key];
                    return (
                      <div
                        key={def.key}
                        onClick={() => handleTogglePermission(def.key)}
                        className={`group flex items-start gap-3 p-3.5 rounded-xl border transition-all cursor-pointer ${
                          isChecked
                            ? 'bg-primary/8 border-primary/40 shadow-xs'
                            : 'bg-card border-border/70 hover:border-primary/40 hover:bg-muted/25'
                        } ${readOnly ? 'cursor-default pointer-events-none' : ''}`}
                      >
                        <div className="shrink-0 mt-0.5" onClick={e => e.stopPropagation()}>
                          <Checkbox
                            id={`perm-${def.key}`}
                            checked={isChecked}
                            disabled={readOnly}
                            onCheckedChange={() => handleTogglePermission(def.key)}
                            className="rounded-md"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-1.5 select-none">
                          <label
                            htmlFor={`perm-${def.key}`}
                            className="block text-sm font-semibold text-foreground leading-snug cursor-pointer break-words"
                          >
                            {def.label}
                          </label>
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {def.description}
                          </p>
                          <code className="inline-block text-[10px] text-muted-foreground/85 font-mono bg-muted/80 border border-border/50 px-1.5 py-0.5 rounded max-w-full break-all">
                            {def.key}
                          </code>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
