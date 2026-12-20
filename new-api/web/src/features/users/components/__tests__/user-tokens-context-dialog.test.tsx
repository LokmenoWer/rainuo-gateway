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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  API_KEY_FORM_DEFAULT_VALUES,
  transformFormDataToPayload,
} from "@/features/keys/lib";
import en from "@/i18n/locales/en.json";
import { api } from "@/lib/api";
import { ROLE } from "@/lib/roles";
import { useAuthStore } from "@/stores/auth-store";

import { UserTokensContextDialog } from "../dialogs/user-tokens-context-dialog";
import { UsersMutateDrawer } from "../users-mutate-drawer";
import { UsersProvider } from "../users-provider";

const i18n = createInstance();
let client: QueryClient;

beforeEach(async () => {
  await i18n.init({
    lng: "en",
    resources: { en },
    interpolation: { escapeValue: false },
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
});

test("admin can list masked user API keys, filter by name, and update per-key raw context policy", async () => {
  const user = userEvent.setup();
  const getSpy = vi.spyOn(api, "get").mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 34,
            user_id: 12,
            name: "cursor-prod",
            masked_key: "sk-abcd****************************wxyz",
            status: 1,
            group: "default",
            created_time: 1762900000,
            accessed_time: 1762900100,
            expired_time: -1,
            record_context: "inherit",
          },
        ],
        total: 1,
        page: 1,
        page_size: 10,
      },
    },
  });
  const putSpy = vi.spyOn(api, "put").mockResolvedValue({
    data: {
      success: true,
      data: {
        id: 34,
        user_id: 12,
        name: "cursor-prod",
        masked_key: "sk-abcd****************************wxyz",
        status: 1,
        group: "default",
        created_time: 1762900000,
        accessed_time: 1762900100,
        expired_time: -1,
        record_context: "enabled",
      },
    },
  });

  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <UserTokensContextDialog
          open
          onOpenChange={() => undefined}
          user={{ id: 12, username: "alice" }}
        />
      </QueryClientProvider>
    </I18nextProvider>,
  );

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("API Key Context Policies")).toBeVisible();
  expect(await within(dialog).findByText("cursor-prod")).toBeVisible();
  expect(
    within(dialog).getByText("sk-abcd****************************wxyz"),
  ).toBeVisible();
  expect(getSpy).toHaveBeenCalledWith("/api/user/12/tokens?p=1&page_size=10");

  // Update policy to "Always record raw context"
  await user.click(
    within(dialog).getByRole("combobox", {
      name: "Raw Context Recording cursor-prod",
    }),
  );
  await user.click(
    await screen.findByRole("option", { name: "Always record raw context" }),
  );

  await waitFor(() =>
    expect(putSpy).toHaveBeenCalledWith(
      "/api/user/12/tokens/34/record_context",
      { record_context: "enabled" },
    ),
  );

  // Search by token keyword
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Token Name" }),
    {
      target: { value: "cursor" },
    },
  );
  await user.click(within(dialog).getByRole("button", { name: "Search" }));

  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      "/api/user/12/tokens?p=1&page_size=10&keyword=cursor",
    ),
  );
});

test("user-facing API key form defaults and payload omit record_context", () => {
  expect("record_context" in API_KEY_FORM_DEFAULT_VALUES).toBe(false);
  const payload = transformFormDataToPayload({
    ...API_KEY_FORM_DEFAULT_VALUES,
    name: "user-self-key",
  });
  expect("record_context" in payload).toBe(false);
});

test("resets keyword and page state when switching target user while dialog remains open", async () => {
  const user = userEvent.setup();
  const getSpy = vi
    .spyOn(api, "get")
    .mockImplementation(async (url: string) => {
      if (url.startsWith("/api/user/12/tokens")) {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: 34,
                  user_id: 12,
                  name: "alice-prod",
                  masked_key: "sk-1111****************************2222",
                  status: 1,
                  group: "default",
                  created_time: 1762900000,
                  accessed_time: 1762900100,
                  expired_time: -1,
                  record_context: "inherit",
                },
              ],
              total: 25,
              page: 1,
              page_size: 10,
            },
          },
        };
      }
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 88,
                user_id: 19,
                name: "bob-default",
                masked_key: "sk-3333****************************4444",
                status: 1,
                group: "default",
                created_time: 1762900000,
                accessed_time: 1762900100,
                expired_time: -1,
                record_context: "enabled",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
          },
        },
      };
    });

  const { rerender } = render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <UserTokensContextDialog
          open
          onOpenChange={() => undefined}
          user={{ id: 12, username: "alice" }}
        />
      </QueryClientProvider>
    </I18nextProvider>,
  );

  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("alice-prod")).toBeVisible();

  // Apply filter and advance to page 2 for alice
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Token Name" }),
    { target: { value: "alice" } },
  );
  await user.click(within(dialog).getByRole("button", { name: "Search" }));
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      "/api/user/12/tokens?p=1&page_size=10&keyword=alice",
    ),
  );

  await user.click(within(dialog).getByRole("button", { name: "Next page" }));
  await waitFor(() =>
    expect(getSpy).toHaveBeenLastCalledWith(
      "/api/user/12/tokens?p=2&page_size=10&keyword=alice",
    ),
  );

  // Switch target user to bob while dialog stays open: must reset keyword='' and p=1
  rerender(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <UserTokensContextDialog
          open
          onOpenChange={() => undefined}
          user={{ id: 19, username: "bob" }}
        />
      </QueryClientProvider>
    </I18nextProvider>,
  );

  expect(await within(dialog).findByText("bob-default")).toBeVisible();
  expect(
    within(dialog).getByRole("textbox", { name: "Token Name" }),
  ).toHaveValue("");
  expect(getSpy).toHaveBeenLastCalledWith(
    "/api/user/19/tokens?p=1&page_size=10",
  );
});

test("UsersMutateDrawer disables API Key Context Policies for peer/higher-role accounts and enables it for manageable users", async () => {
  const prevUser = useAuthStore.getState().auth.user;
  useAuthStore.getState().auth.setUser({
    id: 5,
    username: "admin1",
    role: ROLE.ADMIN,
  });
  vi.spyOn(api, "get").mockImplementation(async (url: string) => {
    if (url === "/api/group/manage") {
      return {
        data: {
          success: true,
          data: [
            {
              id: "default",
              display_name: "Default",
              archived: false,
              ratio: 1,
              models: [],
              members: 0,
            },
          ],
        },
      };
    }
    if (url === "/api/authz/catalog") {
      return { data: { success: true, data: { resources: [], roles: [] } } };
    }
    if (url === "/api/user/6") {
      return {
        data: {
          success: false,
          message: "No permission to access users of same or higher level",
        },
      };
    }
    return {
      data: {
        success: true,
        data: {
          id: 12,
          username: "alice",
          display_name: "Alice",
          role: ROLE.USER,
          status: 1,
          quota: 0,
          used_quota: 0,
          request_count: 0,
          group: "default",
          record_context: "inherit",
        },
      },
    };
  });

  try {
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <UsersProvider>
            <UsersMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={{
                id: 6,
                username: "peeradmin",
                display_name: "Peer Admin",
                role: ROLE.ADMIN,
                status: 1,
                quota: 0,
                used_quota: 0,
                request_count: 0,
                group: "default",
              }}
            />
          </UsersProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    const peerButton = await screen.findByRole("button", {
      name: "API Key Context Policies",
    });
    expect(peerButton).toBeDisabled();

    rerender(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <UsersProvider>
            <UsersMutateDrawer
              open
              onOpenChange={() => undefined}
              currentRow={{
                id: 12,
                username: "alice",
                display_name: "Alice",
                role: ROLE.USER,
                status: 1,
                quota: 0,
                used_quota: 0,
                request_count: 0,
                group: "default",
              }}
            />
          </UsersProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "API Key Context Policies" }),
      ).toBeEnabled(),
    );
  } finally {
    useAuthStore.getState().auth.setUser(prevUser);
  }
});
