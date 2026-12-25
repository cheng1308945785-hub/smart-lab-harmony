import { formBindingData, FormExtensionAbility, formInfo, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import { addWidgetFormId, getWidgetSummary, removeWidgetFormId } from '../common/config';
import { WidgetSummaryData } from '../models/types';

export default class EntryFormAbility extends FormExtensionAbility {
  private buildBindingData(): formBindingData.FormBindingData {
    const summary: WidgetSummaryData = getWidgetSummary(this.context);
    return formBindingData.createFormBindingData(summary as Object);
  }

  onAddForm(want: Want): formBindingData.FormBindingData {
    const params = want.parameters;
    if (params) {
      const idVal = params[formInfo.FormParam.IDENTITY_KEY];
      if (typeof idVal === 'string' && idVal.length > 0) {
        addWidgetFormId(idVal, this.context);
      }
    }
    return this.buildBindingData();
  }

  onCastToNormalForm(formId: string): void {
    addWidgetFormId(formId, this.context);
  }

  onUpdateForm(formId: string): void {
    try {
      formProvider.updateForm(formId, this.buildBindingData()).catch(() => {});
    } catch (error) {
      // ignore form update error
    }
  }

  onFormEvent(formId: string, _message: string): void {
    try {
      formProvider.updateForm(formId, this.buildBindingData()).catch(() => {});
    } catch (error) {
      // ignore form refresh error
    }
  }

  onRemoveForm(formId: string): void {
    removeWidgetFormId(formId, this.context);
  }

  onAcquireFormState(_want: Want): formInfo.FormState {
    return formInfo.FormState.READY;
  }
}
