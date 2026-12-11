import { describe, expect, it } from "vitest"
import { toolSchema } from "../src/mcp/schema"

const object = (property: object) => ({ type: "object", properties: { x: property } })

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

  it("turns a one-element type list into the type itself", () => {
    expect(toolSchema(object({ type: ["string"], description: "X" }), "t")).toEqual({
      type: "object",
      properties: { x: { type: "string", description: "X" } },
    })
  })

  it("splits a type list into one branch per type, with the keywords of each type", () => {
    expect(
      toolSchema(
        {
          type: "object",
          properties: {
            card_ids: {
              type: ["null", "array"],
              items: { type: "string" },
              description: "Card ids",
              default: null,
            },
            target: {
              type: ["null", "object"],
              properties: { id: { type: "string" } },
              required: ["id"],
              additionalProperties: false,
              description: "Target",
            },
            count: { type: ["integer", "number"], minimum: 0, description: "Count" },
            choice: { type: ["string", "null"], enum: ["a", null], description: "Choice" },
          },
        },
        "t",
      ),
    ).toEqual({
      type: "object",
      properties: {
        card_ids: {
          description: "Card ids",
          default: null,
          oneOf: [{ type: "null" }, { type: "array", items: { type: "string" } }],
        },
        target: {
          description: "Target",
          oneOf: [
            { type: "null" },
            {
              type: "object",
              properties: { id: { type: "string" } },
              required: ["id"],
              additionalProperties: false,
            },
          ],
        },
        count: { type: "number", description: "Count (at least 0)" },
        choice: {
          description: "Choice",
          oneOf: [
            { type: "string", enum: ["a"] },
            { type: "null", enum: [null] },
          ],
        },
      },
    })
  })

  it("keeps only the branches its values can match, and becomes plain when one is left", () => {
    expect(
      toolSchema(object({ type: ["string", "null"], enum: ["a", null], description: "A" }), "t"),
    ).toMatchObject({
      properties: {
        x: {
          description: "A",
          oneOf: [
            { type: "string", enum: ["a"] },
            { type: "null", enum: [null] },
          ],
        },
      },
    })
    expect(toolSchema(object({ type: ["string", "null"], enum: ["a"] }), "t")).toMatchObject({
      properties: { x: { type: "string", enum: ["a"] } },
    })
    expect(toolSchema(object({ type: ["object", "string"], const: "a" }), "t")).toMatchObject({
      properties: { x: { type: "string", const: "a" } },
    })
    expect(() => toolSchema(object({ type: ["string", "null"], const: 1 }), "t")).toThrow(
      /matches none of its types/,
    )
  })

  it("refuses a type list it cannot read or that sits beside anyOf", () => {
    expect(() => toolSchema(object({ type: [] }), "t")).toThrow(/\.type is an empty list/)
    expect(() => toolSchema(object({ type: ["string", "string"] }), "t")).toThrow(
      /names "string" more than once/,
    )
    expect(() => toolSchema(object({ type: ["string", "date"] }), "t")).toThrow(
      /type has a name the conversion does not know: "date"/,
    )
    expect(() =>
      toolSchema(object({ type: ["string", "null"], anyOf: [{ type: "string" }] }), "t"),
    ).toThrow(/both a type list and anyOf/)
    expect(() =>
      toolSchema(object({ type: ["string", "null"], items: { type: "string" } }), "t"),
    ).toThrow(/items needs a type among array/)
    expect(() => toolSchema(object({ type: ["string", "null"], minimum: 1 }), "t")).toThrow(
      /minimum needs a type among number, integer/,
    )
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
    expect(() => toolSchema(object({ type: "string", pattern: "a" }), "t")).toThrow(/pattern/)
    expect(() =>
      toolSchema(object({ anyOf: [{ type: "string" }, { type: "string", enum: ["a"] }] }), "t"),
    ).toThrow(/overlap/)
    expect(() => toolSchema({ type: "string" }, "t")).toThrow(/not an object/)
  })

  it("refuses a schema its own result cannot express", () => {
    expect(() => toolSchema({ type: "object", required: ["missing"] }, "t")).toThrow(
      /required names "missing"/,
    )
    expect(() => toolSchema(object({ type: "object", enum: ["a"] }), "t")).toThrow(
      /enum is not supported on type "object"/,
    )
  })
})
