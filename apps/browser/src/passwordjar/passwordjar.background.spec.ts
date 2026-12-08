import { mock, MockProxy } from "jest-mock-extended";

import { JarHostClient, JarHostError } from "./jar-host.client";
import { answerPopup } from "./passwordjar.background";

describe("answerPopup", () => {
  let client: MockProxy<JarHostClient>;

  beforeEach(() => (client = mock<JarHostClient>()));

  it("passes unlock through and returns no secret", async () => {
    await expect(answerPopup(client, { id: 1, type: "unlock", password: "pw" })).resolves.toEqual({
      id: 1,
      ok: true,
      result: {},
    });
    expect(client.unlock).toHaveBeenCalledWith("pw");
  });

  it("passes the host's refusal back", async () => {
    client.unlock.mockRejectedValue(new JarHostError("wrong_password", "wrong password"));
    await expect(answerPopup(client, { id: 2, type: "unlock" })).resolves.toMatchObject({
      ok: false,
      error: { code: "wrong_password" },
    });
  });

  it.each(["fill", "reveal", "add", "list"])("does not offer %s to the popup", async (type) => {
    await expect(answerPopup(client, { id: 3, type, slot: 0 })).resolves.toMatchObject({
      ok: false,
      error: { code: "bad_request" },
    });
    expect(client.fill).not.toHaveBeenCalled();
    expect(client.list).not.toHaveBeenCalled();
  });
});
