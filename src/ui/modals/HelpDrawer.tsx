import { DEFAULT_ADAPTATION_CONFIG, RULE_SLOTS_BY_STAGE, UPGRADES } from '@/domain/config';
import { getStageBenefits } from '@/domain/capabilities';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Sheet } from '@/ui/components';
import { formatFactor, formatRub } from '@/ui/lib/format';

/** Справка «Как играть и как всё устроено» — выдвижная панель с любого экрана. */
export function HelpDrawer() {
  const closeModal = useUiStore((state) => state.closeModal);
  const game = gameStore((state) => state.game);
  const config = game?.config.adaptation ?? DEFAULT_ADAPTATION_CONFIG;
  const alpha = config.alpha.toFixed(2);
  const beta = config.beta.toFixed(2);
  const min = formatFactor(config.min);
  const max = formatFactor(config.max);
  const initial = formatFactor(config.initial);

  return (
    <Sheet
      title="Как играть и как всё устроено"
      onClose={closeModal}
      testId="help-drawer"
      footer={
        <button type="button" className="btn btn--primary btn--md" onClick={closeModal}>
          <span className="btn__label">Понятно</span>
        </button>
      }
    >
      <div className="help">
        <section className="help__section" aria-labelledby="help-play">
          <h3 id="help-play" className="help__title">
            🎯 Как играть
          </h3>
          <p>
            Цель — пройти путь от одного ларька до сети из трёх точек. Вы закупаете товар,
            назначаете цены, продаёте, проживаете дни и следите, чтобы полки не пустели.
          </p>
          <ol className="help__list">
            <li>
              <strong>Закажите товар</strong> на вкладке «Магазин» кнопкой «Поставка» или на вкладке
              «Товары» кнопкой «Заказать».
            </li>
            <li>
              <strong>Продайте вручную</strong> или нажмите «Прожить день» — покупатели придут сами.
            </li>
            <li>
              <strong>Следите за кассой и остатками:</strong> пустые полки — упущенные продажи.
            </li>
            <li>
              <strong>Заберите часть денег.</strong> Можно вывести любую сумму в пределах кассы.
              Оставьте запас для следующей поставки.
            </li>
            <li>
              <strong>Развивайтесь:</strong> «Путь бизнеса» на вкладке «Магазин» показывает условия
              следующего этапа и что он откроет.
            </li>
            <li>
              <strong>Автоматизируйте закупки</strong> правилами на вкладке «Автоматизация» и
              запускайте симуляцию до 30 дней.
            </li>
          </ol>
        </section>

        <section className="help__section" aria-labelledby="help-money">
          <h3 id="help-money" className="help__title">
            💰 Как считаются деньги
          </h3>
          <ul className="help__list">
            <li>
              <strong>Поставка:</strong> запас увеличивается, касса уменьшается на стоимость
              закупки. Заказ оформляется только целиком — если денег не хватает, операция не
              создаётся.
            </li>
            <li>
              <strong>Продажа:</strong> запас уменьшается, касса увеличивается на цену продажи.
              Продать больше остатка нельзя.
            </li>
            <li>
              <strong>Расходы магазина — только закупки товара.</strong> Операционный результат =
              выручка − закупки.
            </li>
            <li>
              <strong>Инвестиции в развитие</strong> (модернизация, открытие точек) и{' '}
              <strong>выводы владельцу</strong> уменьшают кассу, но в расходы и операционный
              результат не входят.
            </li>
            <li>
              <strong>Вывод владельцу.</strong> В кассе становится меньше, в счётчике «У владельца»
              — больше. Он никогда не попадает в расходы.
            </li>
            <li>
              <strong>Сверка:</strong> касса на начало + выручка − закупки − инвестиции − выводы =
              касса на конец. Отклонение показывается как расхождение — в нормальной игре это 0 ₽.
            </li>
            <li>Все суммы — целые рубли.</li>
          </ul>
        </section>

        <section className="help__section" aria-labelledby="help-auto">
          <h3 id="help-auto" className="help__title">
            🤖 Автоматизация
          </h3>
          <ul className="help__list">
            <li>
              Правило звучит так: «если остаток товара ≤ порог, заказать до целевого остатка». Заказ
              равен разнице между целью и текущим остатком.
            </li>
            <li>
              Правила проверяются <strong>утром каждого нового дня</strong>, до продаж. Внутри дня
              они исполняются по порядку создания правил.
            </li>
            <li>
              Заказ <strong>«всё или ничего»</strong>: если денег на весь заказ не хватает, не
              покупается ничего. В журнале появляется событие «Пропущено: мало денег» с нехваткой, а
              касса и остатки не меняются.
            </li>
            <li>
              Слотов правил на этапах: ларёк — {RULE_SLOTS_BY_STAGE.stall}, магазин —{' '}
              {RULE_SLOTS_BY_STAGE.shop}, сеть — {RULE_SLOTS_BY_STAGE.network}. В сети слоты общие
              для всех магазинов. Для пары «магазин × товар» действует только одно правило.
            </li>
            <li>
              Удаление правила не удаляет прошлые операции и события: история остаётся в журналах.
            </li>
          </ul>
        </section>

        <section className="help__section" aria-labelledby="help-adapt">
          <h3 id="help-adapt" className="help__title">
            📈 Адаптация спроса
          </h3>
          <ul className="help__list">
            <li>
              У каждой пары «магазин × товар» есть коэффициент спроса. Старт — {initial}, границы —
              от {min} до {max}. Он умножает базовое ожидание спроса.
            </li>
            <li>
              <strong>Сигнал</strong> — фактические продажи за день по сравнению с базовым
              ожиданием: отношение «продано / база». Продали больше ожидаемого — коэффициент растёт,
              меньше — снижается и плавно возвращается к {initial}.
            </li>
            <li>
              Формула: новый = старый + {alpha} × (продано / база − старый) + {beta} × ({initial} −
              старый), с ограничением [{min}; {max}].
            </li>
            <li>
              <strong>Цензурирование:</strong> если товара не хватило (был дефицит) или полка была
              пуста, день не меняет коэффициент — система не делает вывода из нехватки.
            </li>
            <li>
              Адаптация влияет только на будущие дни и сохраняется в сохранении. Кнопка «Сбросить
              адаптацию» возвращает все коэффициенты к {initial} и очищает журнал сигналов; прошлые
              операции, остатки и касса не меняются.
            </li>
          </ul>
        </section>

        <section className="help__section" aria-labelledby="help-stages">
          <h3 id="help-stages" className="help__title">
            🏪 Этапы развития
          </h3>
          <div className="table-wrap">
            <table className="data-table help-table">
              <thead>
                <tr>
                  <th scope="col">Этап</th>
                  <th scope="col">Условия и цена</th>
                  <th scope="col">Что открывается</th>
                </tr>
              </thead>
              <tbody>
                {(['upgrade_shop', 'open_network', 'open_store'] as const).map((kind) => {
                  const def = UPGRADES[kind];
                  return (
                    <tr key={kind}>
                      <th scope="row">{def.shortTitle}</th>
                      <td>
                        Выручка ≥ {formatRub(def.requiredRevenue)}, касса ≥{' '}
                        {formatRub(def.requiredCash)}, цена перехода {formatRub(def.cost)}
                        {kind === 'open_network' ? '; магазин №1 должен быть магазином' : ''}
                        {kind === 'open_store' ? '; сеть уже открыта' : ''}.
                      </td>
                      <td>
                        <ul className="help-table__list">
                          {getStageBenefits(kind).map((benefit) => (
                            <li key={benefit}>{benefit}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="help__section" aria-labelledby="help-save">
          <h3 id="help-save" className="help__title">
            💾 Сохранение
          </h3>
          <p>
            Прогресс автоматически сохраняется в браузере после каждого действия. В «Настройках»
            можно скачать резервную копию (JSON), импортировать её или начать новую игру. Если
            сохранение повреждено, игра начнётся заново и покажет уведомление.
          </p>
        </section>
      </div>
    </Sheet>
  );
}
