import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { Dataset, ExperimentSummary } from "@code-arena/shared";
import { DatasetTab } from "@/components/experiments/DatasetTab";
import { ResultsTab } from "@/components/experiments/ResultsTab";
import { RunTab } from "@/components/experiments/RunTab";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "../../lib/api";
import { getDataset, isActive, listExperiments } from "../../lib/experimentsApi";

const TABS = ["dataset", "run", "results"] as const;

export function ExperimentsPage() {
  const [params, setParams] = useSearchParams();
  const t = params.get("tab");
  const tab = TABS.find((x) => x === t) ?? "dataset";
  const setTab = (v: string) => setParams(v === "dataset" ? {} : { tab: v }, { replace: true });

  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [dsError, setDsError] = useState<string | null>(null);
  const [list, setList] = useState<ExperimentSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const loadDataset = useCallback(() => {
    getDataset().then((d) => { setDataset(d); setDsError(null); }, (e) => setDsError(errorMessage(e)));
  }, []);
  const loadList = useCallback(() => {
    listExperiments().then((l) => { setList(l); setListError(null); }, (e) => setListError(errorMessage(e)));
  }, []);

  useEffect(loadDataset, [loadDataset]);
  useEffect(loadList, [loadList]);

  const active = list?.some((e) => isActive(e.status)) ?? false;
  useEffect(() => {
    if (!active) return;
    const id = setInterval(loadList, 5000);
    return () => clearInterval(id);
  }, [active, loadList]);

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-2xl font-semibold tracking-tight">Thực nghiệm</h2>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="dataset">Bộ dữ liệu</TabsTrigger>
          <TabsTrigger value="run">Chạy thực nghiệm</TabsTrigger>
          <TabsTrigger value="results">Kết quả</TabsTrigger>
        </TabsList>
        <TabsContent value="dataset" className="mt-2">
          {dsError && <Alert variant="destructive"><AlertDescription>{dsError}</AlertDescription></Alert>}
          {!dataset && !dsError && <div className="flex flex-col gap-2"><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>}
          {dataset && <DatasetTab data={dataset} onChange={setDataset} reload={loadDataset} />}
        </TabsContent>
        <TabsContent value="run" className="mt-2">
          <RunTab dataset={dataset} onCreated={() => { loadList(); setTab("results"); }} />
        </TabsContent>
        <TabsContent value="results" className="mt-2">
          {!list && !listError ? <Skeleton className="h-40 w-full" /> : <ResultsTab list={list} error={listError} reload={loadList} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
