/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  FileSearch,
  Loader2,
  RotateCcw,
  Search,
} from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Dialog } from "@/components/dialog";
import { StatusBadge, type StatusVariant } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { handleServerError } from "@/lib/handle-server-error";
import {
  createServerError,
  getServerErrorMessage,
} from "@/lib/server-error-message";

import {
  getAdminUserTokens,
  updateAdminUserTokenRecordContext,
} from "../../api";
import type { AdminUserToken, RecordContextMode } from "../../types";

interface UserTokensContextDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: {
    id: number;
    username: string;
  } | null;
}

const PAGE_SIZE = 10;

function getTokenStatusConfig(
  status: number,
  t: (key: string) => string,
): { label: string; variant: StatusVariant } {
  switch (status) {
    case 1:
      return { label: t("Enabled"), variant: "success" };
    case 2:
      return { label: t("Disabled"), variant: "neutral" };
    case 3:
      return { label: t("Expired"), variant: "warning" };
    case 4:
      return { label: t("Exhausted"), variant: "danger" };
    default:
      return { label: String(status), variant: "neutral" };
  }
}

export function UserTokensContextDialog({
  open,
  onOpenChange,
  user,
}: UserTokensContextDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draftKeyword, setDraftKeyword] = useState("");
  const [appliedKeyword, setAppliedKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [updatingTokenId, setUpdatingTokenId] = useState<number | null>(null);

  const userId = user?.id ?? 0;

  useEffect(() => {
    setDraftKeyword("");
    setAppliedKeyword("");
    setPage(1);
    setUpdatingTokenId(null);
  }, [open, userId]);

  const policyItems = useMemo(
    () => [
      {
        value: "inherit" as const,
        label: t("Follow global / user setting"),
      },
      {
        value: "enabled" as const,
        label: t("Always record raw context"),
      },
      {
        value: "disabled" as const,
        label: t("Do not record raw context"),
      },
    ],
    [t],
  );

  const { data, error, isError, isLoading, isFetching } = useQuery({
    queryKey: ["admin-user-tokens", userId, page, appliedKeyword],
    enabled: open && userId > 0,
    queryFn: async () => {
      const res = await getAdminUserTokens(userId, {
        p: page,
        page_size: PAGE_SIZE,
        keyword: appliedKeyword || undefined,
      });
      if (!res.success) {
        throw createServerError(res, t("Failed to load API keys"));
      }
      return res;
    },
  });

  const updatePolicyMutation = useMutation({
    mutationFn: async ({
      tokenId,
      recordContext,
    }: {
      tokenId: number;
      recordContext: RecordContextMode;
    }) => {
      setUpdatingTokenId(tokenId);
      const res = await updateAdminUserTokenRecordContext(
        userId,
        tokenId,
        recordContext,
      );
      if (!res.success) {
        throw createServerError(res, t("Failed to update API key"));
      }
      return res;
    },
    onSuccess: async () => {
      toast.success(t("API key raw context policy updated"));
      await queryClient.invalidateQueries({
        queryKey: ["admin-user-tokens", userId],
      });
    },
    onError: (err) => {
      handleServerError(err, t("Failed to update API key"));
    },
    onSettled: () => {
      setUpdatingTokenId(null);
    },
  });

  const items: AdminUserToken[] = data?.data?.items ?? [];
  const total = data?.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleApplySearch = () => {
    setAppliedKeyword(draftKeyword.trim());
    setPage(1);
  };

  const handleResetSearch = () => {
    setDraftKeyword("");
    setAppliedKeyword("");
    setPage(1);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleApplySearch();
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <>
          <FileSearch className="size-5" />
          {t("API Key Context Policies")}
        </>
      }
      description={
        user
          ? t(
              "Manage compliance raw context recording policies for API keys owned by {{username}} (#{{id}}).",
              { username: user.username, id: user.id },
            )
          : t("Manage compliance raw context recording policies for API keys.")
      }
      contentClassName="sm:max-w-2xl"
      titleClassName="flex items-center gap-2"
      contentHeight="auto"
      bodyClassName="space-y-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={draftKeyword}
          onChange={(e) => setDraftKeyword(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("Token Name")}
          aria-label={t("Token Name")}
          className="h-8 flex-1 text-xs"
        />
        <Button
          type="button"
          size="sm"
          className="h-8 gap-1.5"
          onClick={handleApplySearch}
        >
          <Search className="size-3.5" />
          {t("Search")}
        </Button>
        {(draftKeyword || appliedKeyword) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={handleResetSearch}
          >
            <RotateCcw className="size-3.5" />
            {t("Reset")}
          </Button>
        )}
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-10">
          <Loader2 className="text-muted-foreground size-6 animate-spin" />
        </div>
      )}
      {!isLoading && isError && (
        <p className="text-destructive py-8 text-center text-xs">
          {getServerErrorMessage(error, t("Failed to load API keys"))}
        </p>
      )}
      {!isLoading && !isError && items.length === 0 && (
        <p className="text-muted-foreground py-8 text-center text-sm">
          {t("No API keys found for this user.")}
        </p>
      )}
      {!isLoading && !isError && items.length > 0 && (
        <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
          {items.map((token) => {
            const statusCfg = getTokenStatusConfig(token.status, t);
            const currentPolicy: RecordContextMode =
              token.record_context === "enabled" ||
              token.record_context === "disabled"
                ? token.record_context
                : "inherit";
            const isRowUpdating =
              updatePolicyMutation.isPending && updatingTokenId === token.id;

            return (
              <div
                key={token.id}
                className="flex flex-col gap-2.5 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium">
                      {token.name || t("Untitled")}
                    </span>
                    <span className="text-muted-foreground font-mono text-xs">
                      #{token.id}
                    </span>
                    <StatusBadge
                      label={statusCfg.label}
                      variant={statusCfg.variant}
                      size="sm"
                      copyable={false}
                    />
                    {token.group ? (
                      <StatusBadge
                        label={token.group}
                        variant="neutral"
                        size="sm"
                        copyable={false}
                      />
                    ) : null}
                  </div>
                  <p className="text-muted-foreground font-mono text-xs">
                    {token.masked_key}
                  </p>
                </div>

                <div className="w-full shrink-0 sm:w-56">
                  <Select
                    items={policyItems}
                    value={currentPolicy}
                    disabled={isRowUpdating}
                    onValueChange={(value) => {
                      if (
                        value &&
                        (value === "inherit" ||
                          value === "enabled" ||
                          value === "disabled") &&
                        value !== currentPolicy
                      ) {
                        updatePolicyMutation.mutate({
                          tokenId: token.id,
                          recordContext: value,
                        });
                      }
                    }}
                  >
                    <SelectTrigger
                      className="h-8 text-xs"
                      aria-label={`${t("Raw Context Recording")} ${token.name || `#${token.id}`}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {policyItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {t("Total {{total}} records", { total })}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground tabular-nums">
            {page} / {totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={page <= 1 || isFetching}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label={t("Previous page")}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={page >= totalPages || isFetching}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label={t("Next page")}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
