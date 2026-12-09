import { describe, expect, it } from "vitest"
import { toolSchema } from "../src/mcp/schema"

describe("the schema conversion", () => {
  it("drops what the subset cannot say and says it in the description", () => {
    expect(
      toolSchema(
        {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            index: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER,
              description: "Index",
            },
            color: {
              description: "Color",
              anyOf: [{ type: "string", enum: ["dark"] }, { type: "null" }],
            },
            data: {
              type: "object",
              propertyNames: { type: "string" },
              additionalProperties: { type: "string" },
            },
          },
          required: ["index"],
          additionalProperties: false,
        },
        "t",
      ),
    ).toEqual({
      type: "object",
      properties: {
        index: { type: "integer", description: "Index (at least 1)" },
        color: {
          description: "Color",
          oneOf: [{ type: "string", enum: ["dark"] }, { type: "null" }],
        },
        data: { type: "object", description: "(every value: string)" },
      },
      required: ["index"],
      additionalProperties: false,
    })
  })

  it("keeps annotations of the right type and refuses the others", () => {
    expect(
      toolSchema(
        {
          type: "object",
          properties: { x: { type: "string", title: "X", default: "a", examples: ["a"] } },
        },
        "t",
      ),
    ).toMatchObject({ properties: { x: { title: "X", default: "a", examples: ["a"] } } })
    expect(() =>
      toolSchema({ type: "object", properties: { x: { type: "string", description: {} } } }, "t"),
    ).toThrow(/description is not text/)
    expect(() =>
      toolSchema({ type: "object", properties: { x: { type: "string", title: 1 } } }, "t"),
    ).toThrow(/title is not text/)
    expect(() => toolSchema({ type: "object", required: ["a", 1] }, "t")).toThrow(
      /required is not a list of names/,
    )
    expect(() => toolSchema({ type: "object", required: "a" }, "t")).toThrow(
      /required is not a list of names/,
    )
  })

  it("refuses what it does not know or cannot convert faithfully", () => {
    const object = (property: object) => ({ type: "object", properties: { x: property } })
    expect(() => toolSchema(object({ type: "string", pattern: "a" }), "t")).toThrow(/pattern/)
    expect(() =>
      toolSchema(object({ anyOf: [{ type: "string" }, { type: "string", enum: ["a"] }] }), "t"),
    ).toThrow(/overlap/)
    expect(() => toolSchema({ type: "string" }, "t")).toThrow(/not an object/)
  })
})
