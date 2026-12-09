# Keeps the accounts of a choir
{EventEmitter} = require 'events'
path = require 'path'

FEES = adult: 40, student: 15, 'honorary member': 0
[first, second, others...] = Object.keys FEES

class Member extends EventEmitter
  @count: 0
  @from: ({name, kind = 'adult'}) -> new @ name, kind

  constructor: (@name, @kind) ->
    super()
    @paid = []
    Member.count++

  owes: -> FEES[@kind] - @paid.reduce ((a, b) -> a + b), 0

  pay: (amounts...) =>
    @paid.push amount for amount in amounts when amount > 0
    @emit 'settled', this unless @owes() > 0
    this

  toString: -> "#{@name} (#{@kind}): #{if @owes() then @owes() else 'nothing'}"

class Soloist extends Member
  owes: -> Math.max 0, super() - 10

parts = (name.toUpperCase() for name in ['soprano', 'alto', 'tenor', 'bass'] by 2)
squares = (x * x for x in [1..10] when x % 2 is 0)
members = for own kind, fee of FEES
  Member.from name: "A #{kind}", kind: kind

describe = (n) ->
  switch
    when n < 0 then 'credit'
    when 0 <= n < 20 then 'little'
    when n in [20, 30, 40] then 'round'
    else 'much'

countdown = (n) ->
  until n is 0
    yield n--
  return

load = (file, options = {}) ->
  try
    text = await Promise.resolve options.text ? file
    JSON.parse text
  catch {message}
    console.error message
    null
  finally
    options.done?()

pattern = ///
  ^(\d{4})   # year
  -(\d\d)    # month
  #{'-'}(\d\d)$
///i

letter = """
  Dear #{members[0]?.name ? 'member'},
    you owe #{describe members[0].owes()}.
  """

settings =
  rehearsal:
    day: 'Tuesday'
    hours: [19...21]
  rooms: [
    'hall'
    'chapel'
  ]
settings.extra ?= {}
settings.rooms[1..] = ['crypt', 'loft']
total = 0
total += member.owes() for member in members
i = 0
loop
  break if ++i > 3
do (n = total) -> console.log n ** 2, n // 3, n %% 7, not n, n? and n isnt 0
console.log letter, [countdown(3)...], {settings..., total}, pattern.test '2001-02-03'
module.exports = {Member, Soloist, load, parts, squares, base: path.basename __filename}
